/**
 * Diagnostic: encrypt one bid exactly like submitBid does, then parse the
 * EncryptedObject and print every field the Move `submit_encrypted_bid` checks,
 * next to the value it's compared against. Reveals which assertion fails and why.
 *
 * Run:  PACKAGE_ID=0x... npx tsx test/diag.ts
 * (needs network: encrypt reads the committee key-server object + package version)
 */
import { SuiGrpcClient } from '@mysten/sui/grpc';
import { bcs } from '@mysten/sui/bcs';
import { EncryptedObject } from '@mysten/seal';
import { loadConfig, makeSealClient, encryptBid } from '../src/index.js';

function env(n: string): string {
  const v = process.env[n];
  if (!v) throw new Error(`missing env ${n}`);
  return v;
}

async function main() {
  const cfg = loadConfig({ packageId: env('PACKAGE_ID') });
  const sui = new SuiGrpcClient({ network: 'testnet', baseUrl: cfg.endpoints.fullnodeGrpc });
  const seal = makeSealClient(sui, cfg);

  const auctionId = '0x' + '11'.repeat(32); // dummy 32-byte id (encrypt doesn't verify it)
  const identity = new TextEncoder().encode('agent-alpha');
  const data = bcs.u64().serialize(500n).toBytes();

  const ct = await encryptBid(seal, { packageId: cfg.packageId, auctionId, identity, data });
  const p: any = EncryptedObject.parse(ct);

  const dec = new TextDecoder();
  console.log('--- EncryptedObject (parsed) vs Move expectations ---');
  console.log('packageId  parsed :', p.packageId);
  console.log('packageId  expect :', cfg.packageId, '   (Move: @sealed_bid_auction)');
  console.log('id         parsed :', p.id);
  console.log('id         expect :', auctionId.slice(2), '   (Move: object::id(auction).to_bytes())');
  console.log('services   parsed :', JSON.stringify(p.services));
  console.log('services   expect :', JSON.stringify([cfg.seal.committeeObjectId]), '   (Move: auction.key_servers)');
  console.log('threshold  parsed :', p.threshold, '   expect 1');
  console.log('aad        parsed :', p.aad, p.aad ? `("${dec.decode(Uint8Array.from(p.aad))}")` : '');
  console.log('aad        expect : bytes of "agent-alpha"');
  console.log('\n--- full object ---');
  console.dir(p, { depth: 6 });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
