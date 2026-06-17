/**
 * Headless end-to-end workflow test — the SAME orchestrator the React UI uses.
 *
 * Runs the full lifecycle twice on testnet:
 *   1. settle run  — 3 scripted + 1 live agent, winner honors.
 *   2. breach run  — winner reneges, demonstrating the slash beat.
 *
 * Prereqs (same as integration.ts):
 *   env: SUI_PRIVATE_KEY, PACKAGE_ID, REGISTRY_ID  (+ optional LIVE_BACKEND_URL)
 *   the live agent needs the backend running (see ../../backend) or it falls back.
 *
 * Run:  npx tsx test/workflow.ts
 */

import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import {
  AuctionClient,
  runAuction,
  scriptedStrategies,
  ScoringId,
  type AgentSpec,
  type RunHooks,
} from '../src/index.js';

const COIN = '0x2::sui::SUI';
const NOTIONAL = 1_000_000_000n; // 1 SUI in MIST

function env(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`missing env ${name}`);
  return v;
}

const agents: AgentSpec[] = [
  { identity: 'agent-alpha', label: 'Alpha', kind: 'scripted', strategy: scriptedStrategies[0] },
  { identity: 'agent-bravo', label: 'Bravo', kind: 'scripted', strategy: scriptedStrategies[1] },
  { identity: 'agent-charlie', label: 'Charlie', kind: 'scripted', strategy: scriptedStrategies[2] },
  { identity: 'agent-delta-live', label: 'Delta (live)', kind: 'live' },
];

const hooks: RunHooks = {
  onPhase: (p, ctx) => console.log(`  phase=${p}${ctx.auctionId ? ` auction=${ctx.auctionId.slice(0, 10)}…` : ''}`),
  onAgentUpdate: (a) =>
    console.log(
      `   agent ${a.label.padEnd(14)} ${a.kind}${a.source ? `/${a.source}` : ''}` +
        `${a.sealedDigest ? ' sealed' : ''}${a.revealed ? ` revealed=${a.valueBps}bps${a.won ? ' WON' : ''}` : ''}`,
    ),
  onCountdown: (ms) => process.stdout.write(`\r   countdown ${Math.ceil(ms / 1000)}s   `),
  onLog: (m) => console.log(`  · ${m}`),
};

async function main() {
  const signer = Ed25519Keypair.fromSecretKey(env('SUI_PRIVATE_KEY'));
  const client = new AuctionClient({
    signer,
    config: { packageId: env('PACKAGE_ID'), registryId: env('REGISTRY_ID') },
  });
  const liveBackendUrl = process.env.LIVE_BACKEND_URL ?? 'http://localhost:8787';
  console.log('operator:', signer.toSuiAddress());

  console.log('\n=== RUN 1: settle (winner honors) ===');
  const settled = await runAuction(
    client,
    {
      coinType: COIN,
      scoringId: ScoringId.HighestYield,
      ask: { kind: 'rfq', amountMist: NOTIONAL },
      notional: NOTIONAL,
      riskBps: 100,
      deadlineSecs: 20,
      honorWindowSecs: 90,
      referenceBps: 550,
      agents,
      liveBackendUrl,
      breach: false,
    },
    hooks,
  );
  console.log('\nRUN 1 result:', settled.outcome, 'winner', settled.winnerIdentity, settled.digests);

  console.log('\n=== RUN 2: breach (winner reneges -> slash) ===');
  const slashed = await runAuction(
    client,
    {
      coinType: COIN,
      scoringId: ScoringId.HighestYield,
      ask: { kind: 'rfq', amountMist: NOTIONAL },
      notional: NOTIONAL,
      riskBps: 100,
      deadlineSecs: 20,
      honorWindowSecs: 15,
      referenceBps: 550,
      agents,
      liveBackendUrl,
      breach: true,
    },
    hooks,
  );
  console.log('\nRUN 2 result:', slashed.outcome, 'winner', slashed.winnerIdentity, slashed.digests);

  console.log('\nOK — full workflow exercised end-to-end (settle + slash).');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
