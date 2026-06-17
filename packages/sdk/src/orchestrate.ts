// Reusable lifecycle orchestrator. ONE code path drives the entire workflow so
// the headless workflow test and the React UI exercise identical behavior:
//   create -> seal+submit (scripted & live agents) -> close -> committee reveal
//   -> award -> settle | slash.
//
// The orchestrator emits typed step events; consumers (CLI logger, React hook)
// subscribe to render progress. It holds each agent's plaintext bid in memory
// and only marks it "revealed" AFTER the on-chain reveal — mirroring the real
// guarantee (sealed on-chain; nobody could peek or change it).

import type { AuctionClient } from './client.js';
import { ScoringId, type Ask, bondRequired } from './types.js';
import { type BidStrategy } from './strategies.js';
import { liveBid } from './liveAgent.js';

export interface AgentSpec {
  identity: string;
  label: string;
  kind: 'scripted' | 'live';
  /** Required for scripted agents. */
  strategy?: BidStrategy;
}

export interface RunParams {
  coinType: string;
  /** Scoring rule for this surface (RFQ = highest yield, loan = lowest rate). */
  scoringId: ScoringId;
  /** The principal's ask (opaque to the engine; encoded on-chain for display). */
  ask: Ask;
  /** Notional the bond is sized on (coin base units). */
  notional: bigint;
  riskBps: number;
  /** Seconds from now until the bid deadline. */
  deadlineSecs: number;
  /** Seconds the winner has to settle after award. */
  honorWindowSecs: number;
  /** Reference level (bps) the agents bid around. */
  referenceBps: number;
  agents: AgentSpec[];
  /** Live-agent backend base URL (for kind:'live' agents). */
  liveBackendUrl?: string;
  /** If true, the winner reneges and we demonstrate the slash beat. */
  breach?: boolean;
}

export type RunPhase =
  | 'created'
  | 'bidding'
  | 'sealed'
  | 'closed'
  | 'revealing'
  | 'awarded'
  | 'settled'
  | 'slashed';

export interface AgentBidState {
  identity: string;
  label: string;
  kind: 'scripted' | 'live';
  source?: 'live' | 'fallback';
  rationale?: string;
  /** Held hidden until reveal. */
  valueBps: bigint;
  sealedDigest?: string;
  revealed: boolean;
  won: boolean;
}

export interface RunResult {
  auctionId: string;
  winnerIdentity: string;
  winnerValueBps: bigint;
  outcome: 'settled' | 'slashed';
  digests: Record<string, string>;
  agents: AgentBidState[];
}

export interface RunHooks {
  onPhase?: (phase: RunPhase, ctx: { auctionId?: string }) => void;
  onAgentUpdate?: (agent: AgentBidState) => void;
  onCountdown?: (msRemaining: number) => void;
  onLog?: (msg: string) => void;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function isBetter(scoringId: ScoringId, a: bigint, b: bigint): boolean {
  return scoringId === ScoringId.HighestYield ? a > b : a < b;
}

/** Run a full RFQ-style auction. Returns the workflow result. */
export async function runAuction(
  client: AuctionClient,
  params: RunParams,
  hooks: RunHooks = {},
): Promise<RunResult> {
  const log = (m: string) => hooks.onLog?.(m);
  const scoringId = params.scoringId;
  const digests: Record<string, string> = {};

  // --- decide each agent's bid (scripted deterministic / live model call) ---
  const agents: AgentBidState[] = [];
  for (const spec of params.agents) {
    let valueBps: bigint;
    let source: 'live' | 'fallback' | undefined;
    let rationale: string | undefined;
    if (spec.kind === 'live') {
      const lb = await liveBid(
        { scoringId, referenceBps: params.referenceBps },
        { baseUrl: params.liveBackendUrl ?? 'http://localhost:8787' },
      );
      valueBps = lb.valueBps;
      source = lb.source;
      rationale = lb.rationale;
    } else {
      valueBps = spec.strategy!.bid({ scoringId, referenceBps: params.referenceBps });
    }
    const a: AgentBidState = {
      identity: spec.identity,
      label: spec.label,
      kind: spec.kind,
      source,
      rationale,
      valueBps,
      revealed: false,
      won: false,
    };
    agents.push(a);
    hooks.onAgentUpdate?.(a);
  }

  // --- create the auction ---
  const now = Date.now();
  const deadlineMs = BigInt(now + params.deadlineSecs * 1000);
  log('creating auction...');
  const { auctionId, digest: createDigest } = await client.createAuction({
    ask: params.ask,
    scoringId,
    deadlineMs,
    honorWindowMs: BigInt(params.honorWindowSecs * 1000),
    notional: params.notional,
    riskBps: params.riskBps,
    coinType: params.coinType,
  });
  digests.create = createDigest;
  hooks.onPhase?.('created', { auctionId });

  // --- seal + submit every bid ---
  hooks.onPhase?.('bidding', { auctionId });
  for (const a of agents) {
    log(`sealing ${a.label}...`);
    const digest = await client.submitBid(
      {
        auctionId,
        identity: new TextEncoder().encode(a.identity),
        valueBps: a.valueBps,
      },
      { coinType: params.coinType, notional: params.notional, riskBps: params.riskBps },
    );
    a.sealedDigest = digest;
    hooks.onAgentUpdate?.(a);
  }
  hooks.onPhase?.('sealed', { auctionId });

  // --- countdown to deadline ---
  let remaining = Number(deadlineMs) - Date.now();
  while (remaining > 0) {
    hooks.onCountdown?.(remaining);
    await sleep(Math.min(1000, remaining));
    remaining = Number(deadlineMs) - Date.now();
  }
  await sleep(3000); // small buffer so the on-chain Clock is safely past deadline

  // --- close ---
  log('closing...');
  digests.close = await client.close(auctionId, params.coinType);
  hooks.onPhase?.('closed', { auctionId });

  // --- committee-driven reveal + award (no bidder cooperating) ---
  hooks.onPhase?.('revealing', { auctionId });
  log('deriving committee keys + decrypting on-chain...');
  const reveal = await client.revealAndAward(auctionId, params.coinType);
  digests.reveal = reveal.digest;

  // compute the winner from the (now revealable) plaintext we held
  let winner = agents[0];
  for (const a of agents) if (isBetter(scoringId, a.valueBps, winner.valueBps)) winner = a;
  for (const a of agents) {
    a.revealed = true;
    a.won = a.identity === winner.identity;
    hooks.onAgentUpdate?.(a);
  }
  hooks.onPhase?.('awarded', { auctionId });
  log(`winner: ${winner.label} @ ${winner.valueBps}bps`);

  // --- settle or slash ---
  let outcome: 'settled' | 'slashed';
  if (params.breach) {
    log('winner reneges — waiting out the honor window, then slashing...');
    await sleep(params.honorWindowSecs * 1000 + 3000);
    digests.slash = await client.slash(auctionId, params.coinType);
    outcome = 'slashed';
    hooks.onPhase?.('slashed', { auctionId });
  } else {
    // Prefer the Award created by THIS reveal tx; fall back to an owned-object
    // scan only if extraction failed.
    const awardId = reveal.awardId ?? (await client.getOwnedAwardId(params.coinType));
    if (!awardId) throw new Error('could not locate Award object to settle');
    digests.settle = await client.settle(auctionId, awardId, params.coinType);
    outcome = 'settled';
    hooks.onPhase?.('settled', { auctionId });
  }

  return {
    auctionId,
    winnerIdentity: winner.identity,
    winnerValueBps: winner.valueBps,
    outcome,
    digests,
    agents,
  };
}
