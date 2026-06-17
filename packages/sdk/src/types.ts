// Domain types shared by both surfaces. The engine is identical; only the Ask
// schema and the scoring rule differ.

import { bcs } from '@mysten/sui/bcs';

/** Scoring rule ids — must match `scoring.move`. */
export enum ScoringId {
  /** Highest value wins — best-execution RFQ (guaranteed yield, bps). */
  HighestYield = 0,
  /** Lowest value wins — loan terms (all-in rate, bps). */
  LowestRate = 1,
}

export interface RfqAsk {
  kind: 'rfq';
  /** Notional the principal wants the best yield on, in SUI MIST. */
  amountMist: bigint;
}

export interface LoanAsk {
  kind: 'loan';
  /** SUI to borrow, in MIST. */
  borrowMist: bigint;
  /** WAL collateral, in base units. */
  collateral: bigint;
  termDays: number;
}

export type Ask = RfqAsk | LoanAsk;

// BCS layout for the opaque `ask: vector<u8>` stored on-chain. The engine never
// inspects it; the UI decodes it for display.
const AskBcs = bcs.struct('Ask', {
  kind: bcs.u8(), // 0 = rfq, 1 = loan
  a: bcs.u64(), // rfq: amount; loan: borrow
  b: bcs.u64(), // loan: collateral
  c: bcs.u64(), // loan: termDays
});

export function encodeAsk(ask: Ask): Uint8Array {
  if (ask.kind === 'rfq') {
    return AskBcs.serialize({ kind: 0, a: ask.amountMist, b: 0n, c: 0n }).toBytes();
  }
  return AskBcs.serialize({
    kind: 1,
    a: ask.borrowMist,
    b: ask.collateral,
    c: BigInt(ask.termDays),
  }).toBytes();
}

export function decodeAsk(bytes: Uint8Array): Ask {
  const d = AskBcs.parse(bytes);
  if (d.kind === 0) return { kind: 'rfq', amountMist: BigInt(d.a) };
  return {
    kind: 'loan',
    borrowMist: BigInt(d.a),
    collateral: BigInt(d.b),
    termDays: Number(d.c),
  };
}

/** On-chain auction status — mirrors the constants in `auction.move`. */
export enum AuctionStatus {
  Open = 0,
  Closed = 1,
  Awarded = 2,
  Settled = 3,
  Slashed = 4,
}

export interface CreateAuctionParams {
  ask: Ask;
  scoringId: ScoringId;
  /** Absolute deadline (ms since epoch). */
  deadlineMs: bigint;
  /** How long the winner has to settle after award (ms). */
  honorWindowMs: bigint;
  /** Public value the bond is sized on (coin base units). */
  notional: bigint;
  /** Per-auction risk factor (basis points). bond = notional * riskBps / 10_000. */
  riskBps: number;
  /** Coin type for `<T>` (e.g. config.coins.SUI). */
  coinType: string;
}

export interface SealedBidInput {
  auctionId: string;
  /** Identity-seam bytes (stub now; zkLogin / KYC later). */
  identity: Uint8Array;
  /** The objective value to bid (yield/rate in bps). Sealed before submission. */
  valueBps: bigint;
}

export function bondRequired(notional: bigint, riskBps: number): bigint {
  return (notional * BigInt(riskBps)) / 10_000n;
}
