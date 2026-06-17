// Copyright (c) 2026.
// SPDX-License-Identifier: Apache-2.0

/// Purpose-built system of record for the sealed-bid auction engine.
///
/// The `BidRegistry` is a shared object that:
///   - indexes every auction and its status,
///   - enforces one bid per (auction, identity) — the anti-Sybil seam binds to
///     the *identity*, not the address, so a slashed identity stays marked,
///   - records an append-only outcome trail (won / honored / slashed / refunded),
///   - tracks a per-identity slash counter for the "identity gets marked" beat.
///
/// All mutation happens through `public(package)` functions called by the
/// `auction` module; external callers only read via the `public` view functions.
module sealed_bid_auction::registry;

use sui::table::{Self, Table};
use sui::event;

const EDoubleBid: u64 = 0;

// Outcome kinds recorded in the audit trail.
const OUTCOME_WON: u8 = 0;
const OUTCOME_HONORED: u8 = 1;
const OUTCOME_SLASHED: u8 = 2;
const OUTCOME_REFUNDED: u8 = 3;

/// Composite key enforcing one bid per identity per auction.
public struct BidKey has copy, drop, store {
    auction_id: ID,
    identity: vector<u8>,
}

/// One entry in an auction's append-only outcome trail.
public struct Outcome has copy, drop, store {
    kind: u8,
    identity: vector<u8>,
    value: u64,
}

/// Per-auction index record.
public struct AuctionRecord has store {
    principal: address,
    status: u8,
    bid_count: u64,
    winner_identity: vector<u8>,
}

/// The shared system of record.
public struct BidRegistry has key {
    id: UID,
    auctions: Table<ID, AuctionRecord>,
    bidders: Table<BidKey, bool>,
    outcomes: Table<ID, vector<Outcome>>,
    slashed: Table<vector<u8>, u64>,
}

public struct RegistryCreated has copy, drop {
    registry_id: ID,
}

/// Published once: create and share the canonical registry.
fun init(ctx: &mut TxContext) {
    create(ctx);
}

/// Create and share a `BidRegistry`. Public so additional registries can be
/// created in tests or for isolated demos.
public fun create(ctx: &mut TxContext) {
    let reg = BidRegistry {
        id: object::new(ctx),
        auctions: table::new(ctx),
        bidders: table::new(ctx),
        outcomes: table::new(ctx),
        slashed: table::new(ctx),
    };
    event::emit(RegistryCreated { registry_id: object::id(&reg) });
    transfer::share_object(reg);
}

// ----------------------------------------------------------------------------
// package-internal mutators (called by `auction`)
// ----------------------------------------------------------------------------

public(package) fun register_auction(reg: &mut BidRegistry, aid: ID, principal: address) {
    table::add(
        &mut reg.auctions,
        aid,
        AuctionRecord { principal, status: 0, bid_count: 0, winner_identity: vector[] },
    );
    table::add(&mut reg.outcomes, aid, vector[]);
}

/// Reserve an identity for an auction. Aborts with `EDoubleBid` if the identity
/// already bid in this auction. Returns the submission sequence number used for
/// deterministic tie-breaking (earliest valid submission wins ties).
public(package) fun reserve_identity(
    reg: &mut BidRegistry,
    aid: ID,
    identity: vector<u8>,
): u64 {
    let key = BidKey { auction_id: aid, identity };
    assert!(!table::contains(&reg.bidders, key), EDoubleBid);
    table::add(&mut reg.bidders, key, true);
    let rec = table::borrow_mut(&mut reg.auctions, aid);
    let seq = rec.bid_count;
    rec.bid_count = rec.bid_count + 1;
    seq
}

public(package) fun set_status(reg: &mut BidRegistry, aid: ID, status: u8) {
    table::borrow_mut(&mut reg.auctions, aid).status = status;
}

public(package) fun set_winner(reg: &mut BidRegistry, aid: ID, identity: vector<u8>) {
    table::borrow_mut(&mut reg.auctions, aid).winner_identity = identity;
}

public(package) fun record_won(reg: &mut BidRegistry, aid: ID, identity: vector<u8>, value: u64) {
    push_outcome(reg, aid, Outcome { kind: OUTCOME_WON, identity, value });
}

public(package) fun record_refunded(reg: &mut BidRegistry, aid: ID, identity: vector<u8>) {
    push_outcome(reg, aid, Outcome { kind: OUTCOME_REFUNDED, identity, value: 0 });
}

public(package) fun record_honored(reg: &mut BidRegistry, aid: ID, identity: vector<u8>, value: u64) {
    push_outcome(reg, aid, Outcome { kind: OUTCOME_HONORED, identity, value });
}

public(package) fun record_slashed(reg: &mut BidRegistry, aid: ID, identity: vector<u8>) {
    push_outcome(reg, aid, Outcome { kind: OUTCOME_SLASHED, identity, value: 0 });
    if (table::contains(&reg.slashed, identity)) {
        let c = table::borrow_mut(&mut reg.slashed, identity);
        *c = *c + 1;
    } else {
        table::add(&mut reg.slashed, identity, 1);
    }
}

fun push_outcome(reg: &mut BidRegistry, aid: ID, o: Outcome) {
    vector::push_back(table::borrow_mut(&mut reg.outcomes, aid), o);
}

// ----------------------------------------------------------------------------
// public views (for the history UI and tests)
// ----------------------------------------------------------------------------

public fun is_slashed(reg: &BidRegistry, identity: vector<u8>): bool {
    table::contains(&reg.slashed, identity)
}

public fun slash_count(reg: &BidRegistry, identity: vector<u8>): u64 {
    if (table::contains(&reg.slashed, identity)) {
        *table::borrow(&reg.slashed, identity)
    } else { 0 }
}

public fun bid_count(reg: &BidRegistry, aid: ID): u64 {
    table::borrow(&reg.auctions, aid).bid_count
}

public fun auction_status(reg: &BidRegistry, aid: ID): u8 {
    table::borrow(&reg.auctions, aid).status
}

public fun outcome_count(reg: &BidRegistry, aid: ID): u64 {
    vector::length(table::borrow(&reg.outcomes, aid))
}

public fun winner_identity(reg: &BidRegistry, aid: ID): vector<u8> {
    table::borrow(&reg.auctions, aid).winner_identity
}

#[test_only]
public fun create_for_testing(ctx: &mut TxContext) {
    create(ctx);
}
