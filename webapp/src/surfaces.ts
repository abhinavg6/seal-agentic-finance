// Surface configs — one engine, two markets. The ONLY differences are the ask
// schema and the objective scoring rule (see the Mini-PRD §2).

import { ScoringId, type Ask } from '@sealed-bid/sdk';

export interface SurfaceField {
  key: string;
  label: string;
  default: number;
  step?: number;
}

export interface SurfaceConfig {
  id: 'rfq' | 'loan';
  title: string;
  /** One-line request framing shown under the title. */
  subtitle: (f: Record<string, number>) => string;
  scoringId: ScoringId;
  /** Which value beats which — drives the agent prompt + winner pick. */
  objectiveLabel: string;
  /** Label for the primary notional stat. */
  notionalLabel: string;
  defaults: { riskBps: number; deadlineSecs: number; referenceBps: number };
  fields: SurfaceField[];
  /** Map the form to the on-chain ask + the bond notional (coin base units). */
  build: (f: Record<string, number>) => { ask: Ask; notional: bigint };
}

const toMist = (sui: number) => BigInt(Math.round(sui * 1e9));

export const RFQ: SurfaceConfig = {
  id: 'rfq',
  title: 'Best-execution RFQ',
  subtitle: (f) => `Best guaranteed yield on ${f.amount ?? 0} SUI`,
  scoringId: ScoringId.HighestYield,
  objectiveLabel: 'highest guaranteed yield',
  notionalLabel: 'Notional',
  defaults: { riskBps: 100, deadlineSecs: 20, referenceBps: 550 },
  fields: [{ key: 'amount', label: 'Amount (SUI)', default: 1, step: 0.5 }],
  build: (f) => {
    const notional = toMist(f.amount ?? 0);
    return { ask: { kind: 'rfq', amountMist: notional }, notional };
  },
};

export const LOAN: SurfaceConfig = {
  id: 'loan',
  title: 'Loan terms auction',
  subtitle: (f) =>
    `Borrow ${f.borrow ?? 0} SUI against ${f.collateral ?? 0} WAL · ${f.termDays ?? 0}d`,
  scoringId: ScoringId.LowestRate,
  objectiveLabel: 'lowest all-in rate',
  notionalLabel: 'Borrow',
  defaults: { riskBps: 150, deadlineSecs: 20, referenceBps: 850 },
  fields: [
    { key: 'borrow', label: 'Borrow (SUI)', default: 1, step: 0.5 },
    { key: 'collateral', label: 'Collateral (WAL)', default: 3, step: 0.5 },
    { key: 'termDays', label: 'Term (days)', default: 30, step: 1 },
  ],
  build: (f) => {
    const notional = toMist(f.borrow ?? 0); // bond sized on the borrow notional
    return {
      ask: {
        kind: 'loan',
        borrowMist: notional,
        collateral: toMist(f.collateral ?? 0),
        termDays: Math.round(f.termDays ?? 0),
      },
      notional,
    };
  },
};

export const SURFACES: SurfaceConfig[] = [RFQ, LOAN];
