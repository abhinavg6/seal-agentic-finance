// Copyright (c) 2026.
// SPDX-License-Identifier: Apache-2.0

/// Tests for the Seal `seal_approve` policy gate (no cryptography required).
/// The on-chain decryption path itself (`seal_reveal::finalize_reveal`) requires
/// SDK/CLI-generated EncryptedObjects and is exercised by the TypeScript
/// integration test in Week 3 (see ../../docs/SEAL-INTEGRATION.md).
#[test_only]
module sealed_bid_auction::policy_tests;

use sui::test_scenario::{Self as ts, Scenario};
use sui::clock::{Self, Clock};
use sui::sui::SUI;
use sealed_bid_auction::registry::{Self, BidRegistry};
use sealed_bid_auction::auction::{Self, Auction};
use sealed_bid_auction::scoring;
use sealed_bid_auction::policy;

const PRINCIPAL: address = @0xA;
const DEADLINE: u64 = 1_000;

fun start_with_auction(): (Scenario, ID) {
    let mut s = ts::begin(PRINCIPAL);
    registry::create_for_testing(s.ctx());
    let clk = clock::create_for_testing(s.ctx());
    clock::share_for_testing(clk);

    s.next_tx(PRINCIPAL);
    let mut reg = s.take_shared<BidRegistry>();
    let clk2 = s.take_shared<Clock>();
    let aid = auction::create_auction<SUI>(
        &mut reg, b"ask", scoring::scoring_max(),
        DEADLINE, 500, 1_000_000, 100,
        vector[], vector[], 0, &clk2, s.ctx(),
    );
    ts::return_shared(reg);
    ts::return_shared(clk2);
    (s, aid)
}

fun set_time(s: &mut Scenario, t: u64) {
    s.next_tx(PRINCIPAL);
    let mut clk = s.take_shared<Clock>();
    clock::set_for_testing(&mut clk, t);
    ts::return_shared(clk);
}

fun do_close(s: &mut Scenario) {
    s.next_tx(PRINCIPAL);
    let mut reg = s.take_shared<BidRegistry>();
    let mut auction = s.take_shared<Auction<SUI>>();
    let clk = s.take_shared<Clock>();
    auction::close<SUI>(&mut auction, &mut reg, &clk);
    ts::return_shared(reg);
    ts::return_shared(auction);
    ts::return_shared(clk);
}

#[test]
/// After the deadline and once Closed, the committee policy approves.
fun test_policy_approves_after_close() {
    let (mut s, _aid) = start_with_auction();
    set_time(&mut s, DEADLINE);
    do_close(&mut s);

    s.next_tx(PRINCIPAL);
    let auction = s.take_shared<Auction<SUI>>();
    let clk = s.take_shared<Clock>();
    policy::check<SUI>(auction::id_bytes(&auction), &auction, &clk); // must not abort
    ts::return_shared(auction);
    ts::return_shared(clk);
    s.end();
}

#[test]
#[expected_failure(abort_code = sealed_bid_auction::policy::ENoAccess)]
/// Before the deadline (and while Open) the policy denies key derivation.
fun test_policy_denies_before_deadline() {
    let (mut s, _aid) = start_with_auction();
    s.next_tx(PRINCIPAL);
    let auction = s.take_shared<Auction<SUI>>();
    let clk = s.take_shared<Clock>(); // t = 0 < DEADLINE, status Open
    policy::check<SUI>(auction::id_bytes(&auction), &auction, &clk);
    ts::return_shared(auction);
    ts::return_shared(clk);
    s.end();
}

#[test]
#[expected_failure(abort_code = sealed_bid_auction::policy::ENoAccess)]
/// A request for a different identity is denied even after close.
fun test_policy_denies_wrong_identity() {
    let (mut s, _aid) = start_with_auction();
    set_time(&mut s, DEADLINE);
    do_close(&mut s);

    s.next_tx(PRINCIPAL);
    let auction = s.take_shared<Auction<SUI>>();
    let clk = s.take_shared<Clock>();
    policy::check<SUI>(b"not-the-auction-id", &auction, &clk);
    ts::return_shared(auction);
    ts::return_shared(clk);
    s.end();
}
