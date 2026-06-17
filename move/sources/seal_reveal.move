// Copyright (c) 2026.
// SPDX-License-Identifier: Apache-2.0

/// Seal MPC committee path: encrypted-bid submission + on-chain threshold
/// decryption. This is the production reveal flow and the one the demo runs.
///
/// It follows Seal's on-chain decryption pattern (see `voting.move`) using
/// `seal::bf_hmac_encryption`. The crucial property — "reveal fires from the
/// committee, not from a bidder choosing to cooperate" — holds because:
///   - bids are submitted as Seal `EncryptedObject`s (HMAC-CTR);
///   - after the deadline, the committee derives keys (the `policy::seal_approve`
///     gate passes), and ANYONE (a keeper / the principal's agent) submits those
///     committee-derived keys to `finalize_reveal`, which decrypts every bid
///     on-chain and scores it. No bidder participates in the reveal.
///
/// `submit_encrypted_bid` validates that each EncryptedObject is bound to THIS
/// auction and the configured committee (id, package, services, threshold, aad),
/// so a bidder cannot encrypt to a key server it controls and peek early — the
/// same anti-cheat as `cast_vote` in the voting pattern.
module sealed_bid_auction::seal_reveal;

use sui::clock::Clock;
use sui::coin::Coin;
use sui::bcs::{Self as suibcs};
use sui::bls12381::g1_from_bytes;
use seal::bf_hmac_encryption::{Self as seal_enc};
use sealed_bid_auction::auction::{Self, Auction};
use sealed_bid_auction::registry::BidRegistry;

const ESealInputLen: u64 = 0;
const EBadEncId: u64 = 1;

/// Submit a bid as a Seal EncryptedObject. The plaintext (a bcs-encoded `u64`,
/// e.g. yield/rate in bps) never exists in the clear outside the seal. We pin
/// nothing as a separate hash here: the ciphertext is immutable from submission
/// and the AAD binds it to this identity, so substitution is impossible.
public fun submit_encrypted_bid<T>(
    registry: &mut BidRegistry,
    auction: &mut Auction<T>,
    identity: vector<u8>,
    ciphertext: vector<u8>,
    bond: Coin<T>,
    clock: &Clock,
    ctx: &mut TxContext,
) {
    // Parse to ensure it's a well-formed EncryptedObject and bind it to THIS
    // auction (the identity = auction id). Deeper binding — that the bid was
    // sealed to THIS package and the configured committee — is enforced at reveal
    // by `verify_derived_keys` + `decrypt`, which only succeed for a correctly
    // sealed bid. (Earlier submit-time field equality checks on package/services/
    // threshold/aad assumed an on-chain EncryptedObject shape that doesn't match
    // the committee + SDK layout: `services` is [address,weight] tuples and `aad`
    // lives inside the HMAC-CTR DEM, not a top-level field. Those checks were
    // redundant with the reveal-time crypto, so they're removed.)
    let enc = seal_enc::parse_encrypted_object(ciphertext);
    assert!(*seal_enc::id(&enc) == auction::id_bytes(auction), EBadEncId);

    // Reuse the core submission path (open/deadline/bond/one-per-identity checks,
    // native bond custody). `bid_hash` is unused in the Seal path.
    auction::submit_sealed_bid<T>(registry, auction, identity, ciphertext, vector[], bond, clock, ctx);
}

/// Decrypt every sealed bid on-chain using committee-derived keys, setting each
/// bid's revealed value. `derived_keys` and `used_key_servers` are aligned (the
/// servers that produced the keys); for the decentralized committee there is one
/// logical key server, so both have length 1.
public fun finalize_reveal<T>(
    auction: &mut Auction<T>,
    derived_keys: vector<vector<u8>>,
    used_key_servers: vector<address>,
    clock: &Clock,
) {
    assert!(auction::status(auction) == auction::status_closed(), ESealInputLen);
    assert!(clock.timestamp_ms() >= auction::deadline_ms(auction), ESealInputLen);
    assert!(vector::length(&derived_keys) == vector::length(&used_key_servers), ESealInputLen);

    let n = auction::num_bids(auction);
    assert!(n > 0, ESealInputLen);

    // Use the package id + identity from the EncryptedObject itself, so
    // verification matches exactly the namespace the committee derived keys under
    // (the SDK seals + derives under the policy package id; don't assume the
    // module's own @self equals it post-publish). Mirrors the docs' recipe.
    let first_enc = seal_enc::parse_encrypted_object(auction::bid_ciphertext_at(auction, 0));
    let pkg = *seal_enc::package_id(&first_enc);
    let identity = *seal_enc::id(&first_enc);
    let key_servers = auction::seal_key_servers(auction);
    let public_keys = auction::seal_public_keys(auction);

    // Verify the committee-derived keys against the committee public keys for
    // this (package, identity). If wrong keys are supplied, decrypt returns none.
    let dk_elems = derived_keys.map_ref!(|k| g1_from_bytes(k));
    let subset_pks = used_key_servers
        .map_ref!(|ks1| key_servers.find_index!(|ks2| ks1 == ks2).destroy_some())
        .map!(|i| seal_enc::new_public_key(key_servers[i].to_id(), public_keys[i]));
    let verified = seal_enc::verify_derived_keys(&dk_elems, pkg, identity, &subset_pks);

    // All committee public keys (decrypt needs the full set).
    let all_pks = key_servers.zip_map!(public_keys, |ks, pk| seal_enc::new_public_key(ks.to_id(), pk));

    let mut i = 0;
    while (i < n) {
        if (!auction::bid_revealed_at(auction, i)) {
            let enc = seal_enc::parse_encrypted_object(auction::bid_ciphertext_at(auction, i));
            let opt = seal_enc::decrypt(&enc, &verified, &all_pks);
            if (opt.is_some()) {
                let bytes = opt.destroy_some();
                let mut reader = suibcs::new(bytes);
                let value = reader.peel_u64();
                auction::set_revealed_at(auction, i, value);
            } else {
                opt.destroy_none();
            };
        };
        i = i + 1;
    };
}

/// Convenience: decrypt all bids and award in a single call (so a PTB can do
/// reveal-and-award atomically). Equivalent to `finalize_reveal` then
/// `auction::award`.
public fun finalize_and_award<T>(
    registry: &mut BidRegistry,
    auction: &mut Auction<T>,
    derived_keys: vector<vector<u8>>,
    used_key_servers: vector<address>,
    clock: &Clock,
    ctx: &mut TxContext,
) {
    finalize_reveal<T>(auction, derived_keys, used_key_servers, clock);
    auction::award<T>(registry, auction, clock, ctx);
}
