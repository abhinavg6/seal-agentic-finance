// Client for the live model-call bidder agent. The model key lives on the
// backend (off the client); this just POSTs the public auction context and gets
// back a numeric bid, clamped to a sane range with a timeout + scripted fallback.

import type { BidContext } from './strategies.js';
import { ScoringId } from './types.js';

export interface LiveAgentOptions {
  /** Backend base URL, e.g. http://localhost:8787 */
  baseUrl: string;
  timeoutMs?: number;
  /** Inclusive clamp range for the returned bid (bps). */
  minBps?: number;
  maxBps?: number;
}

export interface LiveBid {
  valueBps: bigint;
  rationale: string;
  source: 'live' | 'fallback';
}

export async function liveBid(
  ctx: BidContext,
  opts: LiveAgentOptions,
): Promise<LiveBid> {
  const timeoutMs = opts.timeoutMs ?? 4000;
  const min = opts.minBps ?? 1;
  const max = opts.maxBps ?? Math.max(ctx.referenceBps * 3, 100);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${opts.baseUrl}/agent/bid`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        scoringId: ctx.scoringId,
        objective: ctx.scoringId === ScoringId.HighestYield ? 'highest-yield' : 'lowest-rate',
        referenceBps: ctx.referenceBps,
      }),
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`backend ${res.status}`);
    const json = (await res.json()) as { valueBps: number; rationale?: string };
    const clamped = Math.min(max, Math.max(min, Math.round(json.valueBps)));
    return {
      valueBps: BigInt(clamped),
      rationale: json.rationale ?? '',
      source: 'live',
    };
  } catch {
    // Controlled flourish, not a single point of failure: fall back to a
    // reasonable scripted-style bid so the run never stalls.
    const fallback =
      ctx.scoringId === ScoringId.HighestYield
        ? ctx.referenceBps - 5
        : ctx.referenceBps + 5;
    return {
      valueBps: BigInt(Math.max(min, Math.round(fallback))),
      rationale: 'fallback (live agent unavailable)',
      source: 'fallback',
    };
  } finally {
    clearTimeout(timer);
  }
}
