import { useCallback, useRef, useState } from 'react';
import {
  type AuctionClient,
  type Ask,
  type ScoringId,
  runAuction,
  scriptedStrategies,
  type AgentSpec,
  type AgentBidState,
  type RunPhase,
  type RunResult,
} from '@sealed-bid/sdk';

/** Fully-resolved input for a run (the console builds this per surface). */
export interface RunInput {
  scoringId: ScoringId;
  coinType: string;
  ask: Ask;
  notional: bigint;
  riskBps: number;
  deadlineSecs: number;
  referenceBps: number;
  breach: boolean;
}

export interface RunState {
  phase: RunPhase | 'idle';
  agents: AgentBidState[];
  countdownMs: number;
  logs: { msg: string; digest?: string }[];
  result?: RunResult;
  running: boolean;
  error?: string;
  auctionId?: string;
}

const ROSTER: AgentSpec[] = [
  { identity: 'agent-alpha', label: 'Alpha', kind: 'scripted', strategy: scriptedStrategies[0] },
  { identity: 'agent-bravo', label: 'Bravo', kind: 'scripted', strategy: scriptedStrategies[1] },
  { identity: 'agent-charlie', label: 'Charlie', kind: 'scripted', strategy: scriptedStrategies[2] },
  { identity: 'agent-delta', label: 'Delta', kind: 'live' },
];

const INITIAL: RunState = { phase: 'idle', agents: [], countdownMs: 0, logs: [], running: false };

export function useAuctionRun(client: AuctionClient | null, liveBackendUrl: string) {
  const [state, setState] = useState<RunState>(INITIAL);
  const busy = useRef(false);

  const start = useCallback(
    async (input: RunInput) => {
      if (!client || busy.current) return;
      busy.current = true;
      setState({ ...INITIAL, running: true });

      try {
        const result = await runAuction(
          client,
          {
            coinType: input.coinType,
            scoringId: input.scoringId,
            ask: input.ask,
            notional: input.notional,
            riskBps: input.riskBps,
            deadlineSecs: input.deadlineSecs,
            honorWindowSecs: input.breach ? 12 : 120,
            referenceBps: input.referenceBps,
            agents: ROSTER,
            liveBackendUrl,
            breach: input.breach,
          },
          {
            onPhase: (phase, ctx) =>
              setState((s) => ({ ...s, phase, auctionId: ctx.auctionId ?? s.auctionId })),
            onAgentUpdate: (a) =>
              setState((s) => {
                const agents = s.agents.slice();
                const i = agents.findIndex((x) => x.identity === a.identity);
                if (i >= 0) agents[i] = { ...a };
                else agents.push({ ...a });
                return { ...s, agents };
              }),
            onCountdown: (ms) => setState((s) => ({ ...s, countdownMs: ms })),
            onLog: (msg) => setState((s) => ({ ...s, logs: [...s.logs, { msg }] })),
          },
        );
        setState((s) => ({
          ...s,
          result,
          running: false,
          logs: [
            ...s.logs,
            ...Object.entries(result.digests).map(([k, v]) => ({ msg: k, digest: v })),
          ],
        }));
      } catch (e) {
        setState((s) => ({ ...s, running: false, error: String(e) }));
      } finally {
        busy.current = false;
      }
    },
    [client, liveBackendUrl],
  );

  return { state, start };
}
