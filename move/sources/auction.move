// Copyright (c) 2026.
// SPDX-License-Identifier: Apache-2.0

/// Sealed-Bid Commitment Auction — core lifecycle.
///
/// One coin-generic engine (`<T>`) shared by two surfaces (RFQ / Loan). The
/// lifecycle is: Open -> Closed -> Awarded -> (Settled | Slashed).
///
///   1. create_auction   principal posts the ask, deadline, public notional, risk.
///   2. submit_sealed_bid each provider agent posts a sealed bid + a proportional
///                        bond (held natively as Balance<T> inside the auction).
///   3. close            after the deadline, the auction closes.
///   4. reveal_bid       the committed value is revealed and hash-checked.
///   5. award            objective scoring picks the winner; loser bonds refund;
///                        an `Award` capability is minted to the winner bound to
///                        the exact terms it bid.
///   6a. settle          winner honors within the honor window -> bond returns.
///   6b. slash           winner fails to honor -> bond slashes to the principal
///                        and the identity is marked in the registry.
///
/// WEEK 1 SCOPE: bids are revealed in the clear and pinned by an on-chain hash
/// (`bid_hash = keccak256(bcs(value) || nonce)`), which proves the value is
/// unchanged at reveal. This module is structured so the Seal MPC committee path
/// (on-chain threshold decryption, see build plan §4) replaces the clear-text
/// `reveal_bid` in Week 2 without changing the auction/bond/award/slash flow:
/// the `ciphertext` field already carries the Seal EncryptedObject bytes.
module sealed_bid_auction::auction;

use sui::balance::{Self, Balance};
use sui::coin::{Self, Coin};
use sui::clock::Clock;
use sui::hash;
use sui::event;
use std::bcs;
use std::type_name::{Self, TypeName};
use sealed_bid_auction::registry::{Self, BidRegistry};
use sealed_bid_auction::scoring;

// ---- status codes -----------------------------------------------------------
const STATUS_OPEN: u8 = 0;
const STATUS_CLOSED: u8 = 1;
const STATUS_AWARDED: u8 = 2;
const STATUS_SETTLED: u8 = 3;
const STATUS_SLASHED: u8 = 4;

// ---- errors -----------------------------------------------------------------
const ENotOpen: u64 = 0;
const EDeadlinePassed: u64 = 1;
const EDeadlineNotPassed: u64 = 2;
const EWrongBond: u64 = 3;
const ENotClosed: u64 = 4;
const EBadReveal: u64 = 5;
const ENotAwarded: u64 = 6;
const EHonorWindowOpen: u64 = 7;
const EHonorWindowClosed: u64 = 8;
const EWrongAuction: u64 = 9;
const ENoValidBids: u64 = 10;
const EAlreadyRevealed: u64 = 11;
const ENotWinner: u64 = 12;
const EBidNotFound: u64 = 13;
const EBadScoring: u64 = 14;
const ESealConfig: u64 = 15;

/// A sealed bid, stored inside its `Auction`. Not a standalone object: the bond
/// lives here as a native `Balance<T>` so "bonded to honor your bid" is a
/// property of the asset, not a bolted-on escrow.
public struct SealedBid<phantom T> has store {
    bidder: address,
    /// Identity-seam value (stub now; zkLogin / KYC drops in later). The bond is
    /// bound to this identity; a slash marks the identity in the registry.
    identity: vector<u8>,
    /// Seal EncryptedObject bytes (Week 2). Week 1 stores a placeholder.
    ciphertext: vector<u8>,
    /// keccak256(bcs(value) || nonce), pinned at submission.
    bid_hash: vector<u8>,
    /// Native bond. Sized on the PUBLIC notional, never the sealed value.
    bond: Balance<T>,
    /// Submission order, for deterministic tie-breaking.
    seq: u64,
    /// Revealed objective value (e.g. yield/rate in bps). None until revealed.
    revealed: Option<u64>,
    bond_returned: bool,
}

/// Shared auction object.
public struct Auction<phantom T> has key {
    id: UID,
    principal: address,
    /// BCS of the surface's Ask schema (opaque to the engine).
    ask: vector<u8>,
    scoring_id: u8,
    deadline_ms: u64,
    honor_window_ms: u64,
    /// Public value the bond is sized on.
    notional: u64,
    risk_bps: u16,
    // --- Seal MPC committee config (used by the encrypted-bid path) ---
    // For the decentralized committee these hold ONE logical key server: the
    // committee key-server object id (as address) and its public key, with
    // `seal_threshold = 1`. Empty in the Week-1 clear-text path.
    key_servers: vector<address>,
    public_keys: vector<vector<u8>>,
    seal_threshold: u8,
    coin_type: TypeName,
    status: u8,
    award_ms: Option<u64>,
    bids: vector<SealedBid<T>>,
    winner_idx: Option<u64>,
}

/// Capability minted to the winner. Carries the winning terms so the winner
/// cannot settle on anything other than what it bid.
public struct Award<phantom T> has key, store {
    id: UID,
    auction_id: ID,
    winner: address,
    winner_identity: vector<u8>,
    winning_value: u64,
}

// ---- events -----------------------------------------------------------------
public struct BidSubmitted has copy, drop { auction_id: ID, identity: vector<u8>, bond: u64, seq: u64 }
public struct AuctionClosed has copy, drop { auction_id: ID }
public struct Revealed has copy, drop { auction_id: ID, identity: vector<u8>, value: u64 }
public struct Awarded has copy, drop { auction_id: ID, winner: address, identity: vector<u8>, value: u64 }
public struct Settled has copy, drop { auction_id: ID, identity: vector<u8>, value: u64 }
public struct Slashed has copy, drop { auction_id: ID, identity: vector<u8>, amount: u64 }

// ---- helpers ----------------------------------------------------------------

/// Bond is proportional to the PUBLIC notional and the per-auction risk factor.
public fun bond_required(notional: u64, risk_bps: u16): u64 {
    notional * (risk_bps as u64) / 10_000
}

/// Canonical commitment used both at submission and at reveal.
public fun compute_bid_hash(value: u64, nonce: vector<u8>): vector<u8> {
    let mut data = bcs::to_bytes(&value);
    vector::append(&mut data, nonce);
    hash::keccak256(&data)
}

// ---- lifecycle --------------------------------------------------------------

/// Create and share an auction; index it in the registry. Returns the auction id.
public fun create_auction<T>(
    registry: &mut BidRegistry,
    ask: vector<u8>,
    scoring_id: u8,
    deadline_ms: u64,
    honor_window_ms: u64,
    notional: u64,
    risk_bps: u16,
    key_servers: vector<address>,
    public_keys: vector<vector<u8>>,
    seal_threshold: u8,
    _clock: &Clock,
    ctx: &mut TxContext,
): ID {
    assert!(scoring::is_valid(scoring_id), EBadScoring);
    assert!(vector::length(&key_servers) == vector::length(&public_keys), ESealConfig);
    let auction = Auction<T> {
        id: object::new(ctx),
        principal: ctx.sender(),
        ask,
        scoring_id,
        deadline_ms,
        honor_window_ms,
        notional,
        risk_bps,
        key_servers,
        public_keys,
        seal_threshold,
        coin_type: type_name::with_defining_ids<T>(),
        status: STATUS_OPEN,
        award_ms: option::none(),
        bids: vector[],
        winner_idx: option::none(),
    };
    let aid = object::id(&auction);
    registry::register_auction(registry, aid, ctx.sender());
    transfer::share_object(auction);
    aid
}

/// Submit a sealed bid with a proportional bond. The bond amount must equal
/// `bond_required(notional, risk_bps)` exactly. One bid per identity per auction.
public fun submit_sealed_bid<T>(
    registry: &mut BidRegistry,
    auction: &mut Auction<T>,
    identity: vector<u8>,
    ciphertext: vector<u8>,
    bid_hash: vector<u8>,
    bond: Coin<T>,
    clock: &Clock,
    ctx: &mut TxContext,
) {
    assert!(auction.status == STATUS_OPEN, ENotOpen);
    assert!(clock.timestamp_ms() < auction.deadline_ms, EDeadlinePassed);

    let need = bond_required(auction.notional, auction.risk_bps);
    assert!(coin::value(&bond) == need, EWrongBond);

    let aid = object::id(auction);
    // Aborts on a duplicate identity; returns the submission sequence number.
    let seq = registry::reserve_identity(registry, aid, identity);

    let sealed = SealedBid<T> {
        bidder: ctx.sender(),
        identity,
        ciphertext,
        bid_hash,
        bond: coin::into_balance(bond),
        seq,
        revealed: option::none(),
        bond_returned: false,
    };
    event::emit(BidSubmitted { auction_id: aid, identity, bond: need, seq });
    vector::push_back(&mut auction.bids, sealed);
}

/// Close bidding once the deadline has passed.
public fun close<T>(auction: &mut Auction<T>, registry: &mut BidRegistry, clock: &Clock) {
    assert!(auction.status == STATUS_OPEN, ENotOpen);
    assert!(clock.timestamp_ms() >= auction.deadline_ms, EDeadlineNotPassed);
    auction.status = STATUS_CLOSED;
    let aid = object::id(auction);
    registry::set_status(registry, aid, STATUS_CLOSED);
    event::emit(AuctionClosed { auction_id: aid });
}

/// WEEK 1 reveal: open the committed value and verify it matches the pinned hash.
/// In Week 2 this is replaced by on-chain threshold decryption via the Seal MPC
/// committee (the value is decrypted from `ciphertext`, no bidder cooperation).
public fun reveal_bid<T>(
    auction: &mut Auction<T>,
    identity: vector<u8>,
    value: u64,
    nonce: vector<u8>,
    clock: &Clock,
) {
    assert!(auction.status == STATUS_CLOSED, ENotClosed);
    assert!(clock.timestamp_ms() >= auction.deadline_ms, EDeadlineNotPassed);

    let aid = object::id(auction);
    let idx = find_bid_idx(auction, identity);
    let expected = compute_bid_hash(value, nonce);
    let bid = vector::borrow_mut(&mut auction.bids, idx);
    assert!(option::is_none(&bid.revealed), EAlreadyRevealed);
    assert!(expected == bid.bid_hash, EBadReveal);
    bid.revealed = option::some(value);
    event::emit(Revealed { auction_id: aid, identity, value });
}

/// Score the revealed bids, pick the winner (objective metric; ties -> earliest
/// submission), refund every loser's bond, and mint the `Award` to the winner.
public fun award<T>(
    registry: &mut BidRegistry,
    auction: &mut Auction<T>,
    clock: &Clock,
    ctx: &mut TxContext,
) {
    assert!(auction.status == STATUS_CLOSED, ENotClosed);
    assert!(clock.timestamp_ms() >= auction.deadline_ms, EDeadlineNotPassed);

    let aid = object::id(auction);
    let n = vector::length(&auction.bids);

    // --- find the winning index over revealed bids ---
    let mut best_idx = option::none<u64>();
    let mut best_val = 0u64;
    let mut best_seq = 0u64;
    let mut i = 0;
    while (i < n) {
        let bid = vector::borrow(&auction.bids, i);
        if (option::is_some(&bid.revealed)) {
            let v = *option::borrow(&bid.revealed);
            if (option::is_none(&best_idx)) {
                best_idx = option::some(i);
                best_val = v;
                best_seq = bid.seq;
            } else if (scoring::better(auction.scoring_id, v, best_val)) {
                best_idx = option::some(i);
                best_val = v;
                best_seq = bid.seq;
            } else if (v == best_val && bid.seq < best_seq) {
                best_idx = option::some(i);
                best_seq = bid.seq;
            };
        };
        i = i + 1;
    };
    assert!(option::is_some(&best_idx), ENoValidBids);
    let widx = *option::borrow(&best_idx);

    auction.winner_idx = option::some(widx);
    auction.status = STATUS_AWARDED;
    auction.award_ms = option::some(clock.timestamp_ms());

    // --- refund every loser's bond ---
    let mut j = 0;
    while (j < n) {
        if (j != widx) {
            let bid = vector::borrow_mut(&mut auction.bids, j);
            if (!bid.bond_returned && balance::value(&bid.bond) > 0) {
                let amt = balance::withdraw_all(&mut bid.bond);
                let bidder = bid.bidder;
                let id_copy = bid.identity;
                bid.bond_returned = true;
                transfer::public_transfer(coin::from_balance(amt, ctx), bidder);
                registry::record_refunded(registry, aid, id_copy);
            };
        };
        j = j + 1;
    };

    // --- mint the Award to the winner, bound to its bid terms ---
    let winner_bid = vector::borrow(&auction.bids, widx);
    let winner = winner_bid.bidder;
    let winner_identity = winner_bid.identity;

    registry::set_winner(registry, aid, winner_identity);
    registry::set_status(registry, aid, STATUS_AWARDED);
    registry::record_won(registry, aid, winner_identity, best_val);
    event::emit(Awarded { auction_id: aid, winner, identity: winner_identity, value: best_val });

    let award = Award<T> {
        id: object::new(ctx),
        auction_id: aid,
        winner,
        winner_identity,
        winning_value: best_val,
    };
    transfer::public_transfer(award, winner);
}

/// Winner honors within the honor window. Capability-gated: only the `Award`
/// holder (the winner) can call this, and the terms are taken from the `Award`,
/// so the winner can only settle on what it bid. Returns the winner's bond.
///
/// NOTE (Week 1): this proves the capability + honor-window mechanics and the
/// bond return. The asset-delivery leg (principal funds <-> provider delivery,
/// via Payment Kit) is wired in a later milestone; here settlement records the
/// honored terms and releases the bond.
public fun settle<T>(
    registry: &mut BidRegistry,
    auction: &mut Auction<T>,
    award: Award<T>,
    clock: &Clock,
    ctx: &mut TxContext,
) {
    assert!(auction.status == STATUS_AWARDED, ENotAwarded);
    let aid = object::id(auction);
    assert!(award.auction_id == aid, EWrongAuction);
    assert!(ctx.sender() == award.winner, ENotWinner);

    let end = *option::borrow(&auction.award_ms) + auction.honor_window_ms;
    assert!(clock.timestamp_ms() <= end, EHonorWindowClosed);

    let widx = *option::borrow(&auction.winner_idx);
    let bid = vector::borrow_mut(&mut auction.bids, widx);
    if (!bid.bond_returned && balance::value(&bid.bond) > 0) {
        let amt = balance::withdraw_all(&mut bid.bond);
        let bidder = bid.bidder;
        bid.bond_returned = true;
        transfer::public_transfer(coin::from_balance(amt, ctx), bidder);
    };

    auction.status = STATUS_SETTLED;
    registry::set_status(registry, aid, STATUS_SETTLED);
    registry::record_honored(registry, aid, award.winner_identity, award.winning_value);
    event::emit(Settled { auction_id: aid, identity: award.winner_identity, value: award.winning_value });

    let Award { id, auction_id: _, winner: _, winner_identity: _, winning_value: _ } = award;
    object::delete(id);
}

/// Winner failed to honor within the window: slash its bond to the principal and
/// mark the identity in the registry. Permissionless after the window (a keeper
/// or the principal can trigger it) — the winner's `Award` is not required.
public fun slash<T>(
    registry: &mut BidRegistry,
    auction: &mut Auction<T>,
    clock: &Clock,
    ctx: &mut TxContext,
) {
    assert!(auction.status == STATUS_AWARDED, ENotAwarded);
    let end = *option::borrow(&auction.award_ms) + auction.honor_window_ms;
    assert!(clock.timestamp_ms() > end, EHonorWindowOpen);

    let aid = object::id(auction);
    let principal = auction.principal;
    let widx = *option::borrow(&auction.winner_idx);
    let bid = vector::borrow_mut(&mut auction.bids, widx);

    let mut amount = 0;
    if (!bid.bond_returned && balance::value(&bid.bond) > 0) {
        let amt = balance::withdraw_all(&mut bid.bond);
        amount = balance::value(&amt);
        bid.bond_returned = true;
        transfer::public_transfer(coin::from_balance(amt, ctx), principal);
    };
    let id_copy = bid.identity;

    auction.status = STATUS_SLASHED;
    registry::set_status(registry, aid, STATUS_SLASHED);
    registry::record_slashed(registry, aid, id_copy);
    event::emit(Slashed { auction_id: aid, identity: id_copy, amount });
}

// ---- internal ---------------------------------------------------------------

fun find_bid_idx<T>(auction: &Auction<T>, identity: vector<u8>): u64 {
    let n = vector::length(&auction.bids);
    let mut i = 0;
    while (i < n) {
        if (vector::borrow(&auction.bids, i).identity == identity) {
            return i
        };
        i = i + 1;
    };
    abort EBidNotFound
}

// ---- views ------------------------------------------------------------------

public fun status<T>(a: &Auction<T>): u8 { a.status }

public fun deadline_ms<T>(a: &Auction<T>): u64 { a.deadline_ms }

public fun notional<T>(a: &Auction<T>): u64 { a.notional }

public fun risk_bps<T>(a: &Auction<T>): u16 { a.risk_bps }

public fun num_bids<T>(a: &Auction<T>): u64 { vector::length(&a.bids) }

public fun award_winning_value<T>(aw: &Award<T>): u64 { aw.winning_value }

public fun award_winner<T>(aw: &Award<T>): address { aw.winner }

public fun status_open(): u8 { STATUS_OPEN }
public fun status_closed(): u8 { STATUS_CLOSED }
public fun status_awarded(): u8 { STATUS_AWARDED }
public fun status_settled(): u8 { STATUS_SETTLED }
public fun status_slashed(): u8 { STATUS_SLASHED }

/// Auction object id as bytes — the Seal encryption identity (key-id namespace
/// is `[package_id][auction_id]`). Used by the `seal_approve` policy and to
/// bind each EncryptedObject to this auction.
public fun id_bytes<T>(a: &Auction<T>): vector<u8> {
    object::id(a).to_bytes()
}

public fun seal_threshold<T>(a: &Auction<T>): u8 { a.seal_threshold }

// ---- package-internal hooks for the Seal modules ----------------------------
// These let `seal_reveal` validate and decrypt without exposing SealedBid
// internals to the rest of the world.

public(package) fun seal_key_servers<T>(a: &Auction<T>): vector<address> { a.key_servers }

public(package) fun seal_public_keys<T>(a: &Auction<T>): vector<vector<u8>> { a.public_keys }

public(package) fun bid_revealed_at<T>(a: &Auction<T>, i: u64): bool {
    option::is_some(&vector::borrow(&a.bids, i).revealed)
}

public(package) fun bid_ciphertext_at<T>(a: &Auction<T>, i: u64): vector<u8> {
    vector::borrow(&a.bids, i).ciphertext
}

public(package) fun bid_identity_at<T>(a: &Auction<T>, i: u64): vector<u8> {
    vector::borrow(&a.bids, i).identity
}

/// Set a bid's revealed value and emit the `Revealed` event. Called by the
/// on-chain decryption path after the committee keys decrypt the ciphertext.
public(package) fun set_revealed_at<T>(a: &mut Auction<T>, i: u64, value: u64) {
    let aid = object::id(a);
    let bid = vector::borrow_mut(&mut a.bids, i);
    bid.revealed = option::some(value);
    let identity = bid.identity;
    event::emit(Revealed { auction_id: aid, identity, value });
}
