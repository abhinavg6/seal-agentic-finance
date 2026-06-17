// Copyright (c) 2026.
// SPDX-License-Identifier: Apache-2.0

/// Pure, deterministic objective scoring for the sealed-bid auction engine.
///
/// One engine, two surfaces — the only thing that differs between `/rfq` and
/// `/loan` is the objective metric:
///   - SCORING_MAX (0): highest guaranteed yield wins  (best-execution RFQ)
///   - SCORING_MIN (1): lowest all-in rate wins         (loan terms)
///
/// `better` returns whether a candidate strictly beats the current best under
/// the surface's metric. Ties are NOT decided here — the auction module breaks
/// ties by earliest valid submission (lowest `seq`).
module sealed_bid_auction::scoring;

/// Highest value wins (RFQ: best guaranteed yield).
const SCORING_MAX: u8 = 0;
/// Lowest value wins (Loan: lowest all-in rate).
const SCORING_MIN: u8 = 1;

const EUnknownScoring: u64 = 0;

/// Returns true iff `candidate` is strictly better than `current_best`
/// under the given scoring rule.
public fun better(scoring_id: u8, candidate: u64, current_best: u64): bool {
    if (scoring_id == SCORING_MAX) {
        candidate > current_best
    } else if (scoring_id == SCORING_MIN) {
        candidate < current_best
    } else {
        abort EUnknownScoring
    }
}

/// Returns true iff `scoring_id` is a recognized rule.
public fun is_valid(scoring_id: u8): bool {
    scoring_id == SCORING_MAX || scoring_id == SCORING_MIN
}

public fun scoring_max(): u8 { SCORING_MAX }

public fun scoring_min(): u8 { SCORING_MIN }
