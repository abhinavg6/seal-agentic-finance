// Copyright (c) 2026.
// SPDX-License-Identifier: Apache-2.0

#[test_only]
module sealed_bid_auction::auction_tests;

use sui::test_scenario::{Self as ts, Scenario};
use sui::clock::{Self, Clock};
use sui::coin::{Self, Coin};
use sui::sui::SUI;
use sealed_bid_auction::registry::{Self, BidRegistry};
use sealed_bid_auction::auction::{Self, Auction, Award};
use sealed_bid_auction::scoring;

const PRINCIPAL: address = @0xA;
const ALICE: address = @0xB1; // identity id-A
const BOB: address = @0xB2;   // identity id-B (wins the RFQ with highest yield)
const CAROL: address = @0xB3; // identity id-C

const NOTIONAL: u64 = 1_000_000;
const RISK_BPS: u16 = 100;       // 1% -> bond = 10_000
const REQUIRED_BOND: u64 = 10_000;
const DEADLINE: u64 = 1_000;
const HONOR_WINDOW: u64 = 500;

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

fun start(): Scenario {
    let mut s = ts::begin(PRINCIPAL);
    registry::create_for_testing(s.ctx());
    let clk = clock::create_for_testing(s.ctx());
    clock::share_for_testing(clk);
    s
}

fun create_rfq(s: &mut Scenario): ID {
    s.next_tx(PRINCIPAL);
    let mut reg = s.take_shared<BidRegistry>();
    let clk = s.take_shared<Clock>();
    let aid = auction::create_auction<SUI>(
        &mut reg,
        b"best-yield-on-1m-SUI",
        scoring::scoring_max(),
        DEADLINE,
        HONOR_WINDOW,
        NOTIONAL,
        RISK_BPS,
        vector[],   // key_servers (clear-text path)
        vector[],   // public_keys
        0,          // seal_threshold
        &clk,
        s.ctx(),
    );
    ts::return_shared(reg);
    ts::return_shared(clk);
    aid
}

fun set_time(s: &mut Scenario, t: u64) {
    s.next_tx(PRINCIPAL);
    let mut clk = s.take_shared<Clock>();
    clock::set_for_testing(&mut clk, t);
    ts::return_shared(clk);
}

fun do_bid(s: &mut Scenario, bidder: address, identity: vector<u8>, value: u64, nonce: vector<u8>) {
    s.next_tx(bidder);
    let mut reg = s.take_shared<BidRegistry>();
    let mut auction = s.take_shared<Auction<SUI>>();
    let clk = s.take_shared<Clock>();
    let bond = coin::mint_for_testing<SUI>(REQUIRED_BOND, s.ctx());
    let h = auction::compute_bid_hash(value, nonce);
    auction::submit_sealed_bid<SUI>(&mut reg, &mut auction, identity, b"sealed-ct", h, bond, &clk, s.ctx());
    ts::return_shared(reg);
    ts::return_shared(auction);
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

fun do_reveal(s: &mut Scenario, identity: vector<u8>, value: u64, nonce: vector<u8>) {
    s.next_tx(PRINCIPAL);
    let mut auction = s.take_shared<Auction<SUI>>();
    let clk = s.take_shared<Clock>();
    auction::reveal_bid<SUI>(&mut auction, identity, value, nonce, &clk);
    ts::return_shared(auction);
    ts::return_shared(clk);
}

fun do_award(s: &mut Scenario) {
    s.next_tx(PRINCIPAL);
    let mut reg = s.take_shared<BidRegistry>();
    let mut auction = s.take_shared<Auction<SUI>>();
    let clk = s.take_shared<Clock>();
    auction::award<SUI>(&mut reg, &mut auction, &clk, s.ctx());
    ts::return_shared(reg);
    ts::return_shared(auction);
    ts::return_shared(clk);
}

/// Assert `addr` received exactly one Coin<SUI> of `amount`, then burn it.
fun assert_received(s: &mut Scenario, addr: address, amount: u64) {
    s.next_tx(addr);
    let c = s.take_from_sender<Coin<SUI>>();
    assert!(coin::value(&c) == amount, 999);
    coin::burn_for_testing(c);
}

// ---------------------------------------------------------------------------
// tests
// ---------------------------------------------------------------------------

#[test]
fun test_bond_required_formula() {
    assert!(auction::bond_required(1_000_000, 100) == 10_000, 0);
    assert!(auction::bond_required(1_000_000, 250) == 25_000, 1);
    assert!(auction::bond_required(0, 100) == 0, 2);
}

#[test]
/// Full RFQ happy path: 3 sealed bids, highest yield wins, losers refunded,
/// winner settles within the honor window and gets its bond back.
fun test_rfq_happy_path() {
    let mut s = start();
    let aid = create_rfq(&mut s);

    do_bid(&mut s, ALICE, b"id-A", 500, b"nonce-a");
    do_bid(&mut s, BOB,   b"id-B", 700, b"nonce-b"); // highest yield -> winner
    do_bid(&mut s, CAROL, b"id-C", 600, b"nonce-c");

    set_time(&mut s, DEADLINE);
    do_close(&mut s);

    do_reveal(&mut s, b"id-A", 500, b"nonce-a");
    do_reveal(&mut s, b"id-B", 700, b"nonce-b");
    do_reveal(&mut s, b"id-C", 600, b"nonce-c");

    do_award(&mut s);

    // losers refunded their bonds
    assert_received(&mut s, ALICE, REQUIRED_BOND);
    assert_received(&mut s, CAROL, REQUIRED_BOND);

    // registry reflects the win
    s.next_tx(PRINCIPAL);
    {
        let reg = s.take_shared<BidRegistry>();
        assert!(registry::winner_identity(&reg, aid) == b"id-B", 10);
        assert!(registry::bid_count(&reg, aid) == 3, 11);
        // 2 refunded + 1 won = 3 outcomes so far
        assert!(registry::outcome_count(&reg, aid) == 3, 12);
        ts::return_shared(reg);
    };

    // winner settles within the honor window (clock still at DEADLINE)
    s.next_tx(BOB);
    {
        let mut reg = s.take_shared<BidRegistry>();
        let mut auction = s.take_shared<Auction<SUI>>();
        let clk = s.take_shared<Clock>();
        let award = s.take_from_sender<Award<SUI>>();
        assert!(auction::award_winning_value(&award) == 700, 20);
        auction::settle<SUI>(&mut reg, &mut auction, award, &clk, s.ctx());
        assert!(auction::status(&auction) == auction::status_settled(), 21);
        ts::return_shared(reg);
        ts::return_shared(auction);
        ts::return_shared(clk);
    };

    // winner got its bond back
    assert_received(&mut s, BOB, REQUIRED_BOND);

    s.end();
}

#[test]
/// Breach beat: winner never settles; after the honor window the bond is slashed
/// to the principal and the identity is marked in the registry.
fun test_slash_on_renege() {
    let mut s = start();
    create_rfq(&mut s);

    do_bid(&mut s, ALICE, b"id-A", 500, b"nonce-a");
    do_bid(&mut s, BOB,   b"id-B", 700, b"nonce-b"); // winner who will renege
    do_bid(&mut s, CAROL, b"id-C", 600, b"nonce-c");

    set_time(&mut s, DEADLINE);
    do_close(&mut s);
    do_reveal(&mut s, b"id-A", 500, b"nonce-a");
    do_reveal(&mut s, b"id-B", 700, b"nonce-b");
    do_reveal(&mut s, b"id-C", 600, b"nonce-c");
    do_award(&mut s);

    // losers still refunded at award time
    assert_received(&mut s, ALICE, REQUIRED_BOND);
    assert_received(&mut s, CAROL, REQUIRED_BOND);

    // move past the honor window and slash
    set_time(&mut s, DEADLINE + HONOR_WINDOW + 1);
    s.next_tx(PRINCIPAL);
    {
        let mut reg = s.take_shared<BidRegistry>();
        let mut auction = s.take_shared<Auction<SUI>>();
        let clk = s.take_shared<Clock>();
        auction::slash<SUI>(&mut reg, &mut auction, &clk, s.ctx());
        assert!(auction::status(&auction) == auction::status_slashed(), 30);
        assert!(registry::is_slashed(&reg, b"id-B"), 31);
        assert!(registry::slash_count(&reg, b"id-B") == 1, 32);
        ts::return_shared(reg);
        ts::return_shared(auction);
        ts::return_shared(clk);
    };

    // slashed bond went to the principal
    assert_received(&mut s, PRINCIPAL, REQUIRED_BOND);

    s.end();
}

#[test]
/// Loan surface uses the same engine with the min-rate scoring rule.
fun test_loan_lowest_rate_wins() {
    let mut s = start();

    s.next_tx(PRINCIPAL);
    let aid;
    {
        let mut reg = s.take_shared<BidRegistry>();
        let clk = s.take_shared<Clock>();
        aid = auction::create_auction<SUI>(
            &mut reg, b"borrow-1m-SUI-vs-WAL", scoring::scoring_min(),
            DEADLINE, HONOR_WINDOW, NOTIONAL, RISK_BPS,
            vector[], vector[], 0, &clk, s.ctx(),
        );
        ts::return_shared(reg);
        ts::return_shared(clk);
    };

    do_bid(&mut s, ALICE, b"id-A", 900, b"na"); // 9.00%
    do_bid(&mut s, BOB,   b"id-B", 850, b"nb"); // 8.50% lowest -> winner
    do_bid(&mut s, CAROL, b"id-C", 875, b"nc"); // 8.75%

    set_time(&mut s, DEADLINE);
    do_close(&mut s);
    do_reveal(&mut s, b"id-A", 900, b"na");
    do_reveal(&mut s, b"id-B", 850, b"nb");
    do_reveal(&mut s, b"id-C", 875, b"nc");
    do_award(&mut s);

    s.next_tx(PRINCIPAL);
    {
        let reg = s.take_shared<BidRegistry>();
        assert!(registry::winner_identity(&reg, aid) == b"id-B", 40);
        ts::return_shared(reg);
    };

    s.end();
}

#[test]
#[expected_failure(abort_code = sealed_bid_auction::registry::EDoubleBid)]
fun test_double_bid_rejected() {
    let mut s = start();
    create_rfq(&mut s);
    do_bid(&mut s, BOB, b"id-B", 700, b"n1");
    do_bid(&mut s, BOB, b"id-B", 800, b"n2"); // same identity -> abort
    s.end();
}

#[test]
#[expected_failure(abort_code = sealed_bid_auction::auction::EWrongBond)]
fun test_wrong_bond_rejected() {
    let mut s = start();
    create_rfq(&mut s);
    s.next_tx(BOB);
    let mut reg = s.take_shared<BidRegistry>();
    let mut auction = s.take_shared<Auction<SUI>>();
    let clk = s.take_shared<Clock>();
    let bond = coin::mint_for_testing<SUI>(REQUIRED_BOND - 1, s.ctx()); // too small
    let h = auction::compute_bid_hash(700, b"n");
    auction::submit_sealed_bid<SUI>(&mut reg, &mut auction, b"id-B", b"ct", h, bond, &clk, s.ctx());
    ts::return_shared(reg);
    ts::return_shared(auction);
    ts::return_shared(clk);
    s.end();
}

#[test]
#[expected_failure(abort_code = sealed_bid_auction::auction::EBadReveal)]
fun test_tampered_reveal_rejected() {
    let mut s = start();
    create_rfq(&mut s);
    do_bid(&mut s, BOB, b"id-B", 700, b"nonce-b");
    set_time(&mut s, DEADLINE);
    do_close(&mut s);
    do_reveal(&mut s, b"id-B", 750, b"nonce-b"); // wrong value -> hash mismatch
    s.end();
}

#[test]
#[expected_failure(abort_code = sealed_bid_auction::auction::EDeadlinePassed)]
fun test_bid_after_deadline_rejected() {
    let mut s = start();
    create_rfq(&mut s);
    set_time(&mut s, DEADLINE); // at/after deadline, bidding is closed
    do_bid(&mut s, BOB, b"id-B", 700, b"n");
    s.end();
}
