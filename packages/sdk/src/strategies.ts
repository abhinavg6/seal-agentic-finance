// Scripted bidder strategies — deterministic so the headline demo run is
// reliable. The live model agent (backend) competes alongside these.

import { ScoringId } from './types.js';

export interface BidContext {
  scoringId: ScoringId;
  /** A reference level in bps the strategies vary around (e.g. market mid). */
  referenceBps: number;
}

export interface BidStrategy {
  name: string;
  kind: 'scripted';
  /** Returns a bid value in bps. */
  bid(ctx: BidContext): bigint;
}

// For HighestYield (RFQ), bidding higher is more competitive (caps at reference).
// For LowestRate (loan), bidding lower is more competitive (floors at reference).
function shade(ctx: BidContext, deltaBps: number): bigint {
  const v =
    ctx.scoringId === ScoringId.HighestYield
      ? ctx.referenceBps - deltaBps
      : ctx.referenceBps + deltaBps;
  return BigInt(Math.max(0, Math.round(v)));
}

export const aggressive: BidStrategy = {
  name: 'Aggressive',
  kind: 'scripted',
  bid: (ctx) => shade(ctx, 2),
};

export const median: BidStrategy = {
  name: 'Median',
  kind: 'scripted',
  bid: (ctx) => shade(ctx, 8),
};

export const tail: BidStrategy = {
  name: 'Conservative',
  kind: 'scripted',
  bid: (ctx) => shade(ctx, 18),
};

export const scriptedStrategies: BidStrategy[] = [aggressive, median, tail];
