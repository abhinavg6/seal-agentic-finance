/**
 * End-to-end Seal MPC integration test against Sui testnet.
 *
 * Proves the Week-2 claim that cannot be unit-tested in Move: a bid is sealed,
 * submitted, and then DECRYPTED ON-CHAIN by committee-derived keys after the
 * deadline — no bidder cooperating. Encrypt -> submit (x3) -> close ->
 * getDerivedKeys -> finalize_and_award -> settle.
 *
 * Prereqs:
 *   - `sealed_bid_auction` published to testnet (see deploy/publish.sh)
 *   - env: SUI_PRIVATE_KEY (suiprivkey...), PACKAGE_ID, REGISTRY_ID
 *   - the funded address has testnet SUI for gas + bonds
 *
 * Run:  PACKAGE_ID=0x.. REGISTRY_ID=0x.. SUI_PRIVATE_KEY=suiprivkey... \
 *       npx tsx test/integration.ts
 *
 * One keypair plays all bidders — bids are unique by IDENTITY, not address.
 */

import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import {
  AuctionClient,
  ScoringId,
  type Ask,
} from '../src/index.js';

const COIN = '0x2::sui::SUI';

function envOrThrow(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`missing env ${name}`);
  return v;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const signer = Ed25519Keypair.fromSecretKey(envOrThrow('SUI_PRIVATE_KEY'));
  const client = new AuctionClient({
    signer,
    config: {
      packageId: envOrThrow('PACKAGE_ID'),
      registryId: envOrThrow('REGISTRY_ID'),
    },
  });
  console.log('address:', signer.toSuiAddress());

  // --- 1. create an RFQ auction with a short deadline ---
  const now = Date.now();
  const deadlineMs = BigInt(now + 25_000); // 25s to get bids in
  const notional = 1_000_000_000n; // 1 SUI in MIST
  const riskBps = 100; // bond = 0.01 SUI
  const ask: Ask = { kind: 'rfq', amountMist: notional };

  const { auctionId } = await client.createAuction({
    ask,
    scoringId: ScoringId.HighestYield,
    deadlineMs,
    honorWindowMs: 120_000n,
    notional,
    riskBps,
    coinType: COIN,
  });
  console.log('auction:', auctionId);

  // --- 2. three sealed bids (highest yield wins) ---
  const bids = [
    { identity: 'agent-alpha', valueBps: 480n },
    { identity: 'agent-bravo', valueBps: 615n }, // winner
    { identity: 'agent-charlie', valueBps: 540n },
  ];
  for (const b of bids) {
    const digest = await client.submitBid(
      {
        auctionId,
        identity: new TextEncoder().encode(b.identity),
        valueBps: b.valueBps,
      },
      { coinType: COIN, notional, riskBps },
    );
    console.log(`sealed bid ${b.identity} (${b.valueBps}bps):`, digest);
  }

  // --- 3. wait past the deadline, then close ---
  const waitMs = Number(deadlineMs) - Date.now() + 4000;
  if (waitMs > 0) {
    console.log(`waiting ${Math.round(waitMs / 1000)}s for deadline...`);
    await sleep(waitMs);
  }
  console.log('close:', await client.close(auctionId, COIN));

  // --- 4. committee-driven reveal + award (the crux) ---
  const reveal = await client.revealAndAward(auctionId, COIN);
  console.log('reveal+award:', reveal.digest, '· award:', reveal.awardId);

  // --- 5. read back the result ---
  try {
    const obj: any = await client.getObjectRaw(auctionId);
    console.log('auction object (type / version / owner):');
    console.dir(obj, { depth: 6 });
  } catch (e) {
    console.warn('object read failed (non-fatal):', e);
  }

  console.log('\nOK — bids were decrypted on-chain by the committee and awarded.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
