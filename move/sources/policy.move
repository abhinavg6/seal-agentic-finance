// Copyright (c) 2026.
// SPDX-License-Identifier: Apache-2.0

/// Seal access-control policy for the sealed-bid auction.
///
/// This is the function the Seal key servers (MPC committee) evaluate via
/// `dry_run_transaction_block` before releasing decryption keys. It combines the
/// time-lock gate (from Seal's `tle.move`) with an auction-state gate, so the
/// committee will only ever derive keys once:
///   - the requested identity is exactly this auction's id, AND
///   - the bid deadline has passed, AND
///   - the auction is Closed.
///
/// Until all three hold, decryption keys cannot be obtained from the committee —
/// so a sealed bid is private during the auction and reveals only after close,
/// with no bidder able to peek early or withhold. The function is side-effect
/// free (a Seal requirement) and reads only monotonic fields, so it is safe
/// under the full-node dry-run evaluation model.
module sealed_bid_auction::policy;

use sui::clock::Clock;
use sealed_bid_auction::auction::{Self, Auction};

const ENoAccess: u64 = 0;

/// Seal evaluates `seal_approve*`; first arg is the requested identity (without
/// the package-id prefix). Here the identity is the auction object id.
entry fun seal_approve<T>(id: vector<u8>, auction: &Auction<T>, clock: &Clock) {
    assert!(id == auction::id_bytes(auction), ENoAccess);
    assert!(clock.timestamp_ms() >= auction::deadline_ms(auction), ENoAccess);
    assert!(auction::status(auction) == auction::status_closed(), ENoAccess);
}

#[test_only]
/// Test shim so the policy can be exercised from unit tests (entry funs are
/// callable from tests, but a wrapper keeps the abort code addressable).
public fun check<T>(id: vector<u8>, auction: &Auction<T>, clock: &Clock) {
    seal_approve(id, auction, clock)
}
