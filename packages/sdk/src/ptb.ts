// Programmable transaction builders for every entry point. Argument order
// mirrors the Move signatures exactly (see move/sources/*.move).

import { Transaction } from '@mysten/sui/transactions';
import type { TransactionObjectArgument } from '@mysten/sui/transactions';
import { bcs } from '@mysten/sui/bcs';

const CLOCK = '0x6';

/** vector<vector<u8>> argument. */
function vecVecU8(tx: Transaction, items: Uint8Array[]) {
  return tx.pure(
    bcs.vector(bcs.vector(bcs.u8())).serialize(items.map((b) => Array.from(b))).toBytes(),
  );
}

export function buildCreateAuction(args: {
  packageId: string;
  registryId: string;
  coinType: string;
  ask: Uint8Array;
  scoringId: number;
  deadlineMs: bigint;
  honorWindowMs: bigint;
  notional: bigint;
  riskBps: number;
  keyServers: string[]; // committee object ids (addresses)
  publicKeys: Uint8Array[]; // committee public keys
  sealThreshold: number;
}): Transaction {
  const tx = new Transaction();
  tx.moveCall({
    target: `${args.packageId}::auction::create_auction`,
    typeArguments: [args.coinType],
    arguments: [
      tx.object(args.registryId),
      tx.pure.vector('u8', Array.from(args.ask)),
      tx.pure.u8(args.scoringId),
      tx.pure.u64(args.deadlineMs),
      tx.pure.u64(args.honorWindowMs),
      tx.pure.u64(args.notional),
      tx.pure.u16(args.riskBps),
      tx.pure.vector('address', args.keyServers),
      vecVecU8(tx, args.publicKeys),
      tx.pure.u8(args.sealThreshold),
      tx.object(CLOCK),
    ],
  });
  return tx;
}

export function buildSubmitEncryptedBid(args: {
  packageId: string;
  registryId: string;
  auctionId: string;
  coinType: string;
  identity: Uint8Array;
  ciphertext: Uint8Array;
  bondAmount: bigint;
  /** Optional explicit bond coin; defaults to splitting from gas (SUI bond). */
  bondCoin?: TransactionObjectArgument;
}): Transaction {
  const tx = new Transaction();
  const bond = args.bondCoin ?? tx.splitCoins(tx.gas, [args.bondAmount])[0];
  tx.moveCall({
    target: `${args.packageId}::seal_reveal::submit_encrypted_bid`,
    typeArguments: [args.coinType],
    arguments: [
      tx.object(args.registryId),
      tx.object(args.auctionId),
      tx.pure.vector('u8', Array.from(args.identity)),
      tx.pure.vector('u8', Array.from(args.ciphertext)),
      bond,
      tx.object(CLOCK),
    ],
  });
  return tx;
}

export function buildClose(args: {
  packageId: string;
  registryId: string;
  auctionId: string;
  coinType: string;
}): Transaction {
  const tx = new Transaction();
  tx.moveCall({
    target: `${args.packageId}::auction::close`,
    typeArguments: [args.coinType],
    arguments: [tx.object(args.auctionId), tx.object(args.registryId), tx.object(CLOCK)],
  });
  return tx;
}

/** seal_approve call, built only to be serialized to txBytes for getDerivedKeys. */
export function buildSealApprove(args: {
  packageId: string;
  auctionId: string;
  coinType: string;
  /** auction id bytes (the Seal identity). */
  idBytes: Uint8Array;
}): Transaction {
  const tx = new Transaction();
  tx.moveCall({
    target: `${args.packageId}::policy::seal_approve`,
    typeArguments: [args.coinType],
    arguments: [
      tx.pure.vector('u8', Array.from(args.idBytes)),
      tx.object(args.auctionId),
      tx.object(CLOCK),
    ],
  });
  return tx;
}

export function buildFinalizeAndAward(args: {
  packageId: string;
  registryId: string;
  auctionId: string;
  coinType: string;
  derivedKeys: Uint8Array[];
  usedKeyServers: string[];
}): Transaction {
  const tx = new Transaction();
  tx.moveCall({
    target: `${args.packageId}::seal_reveal::finalize_and_award`,
    typeArguments: [args.coinType],
    arguments: [
      tx.object(args.registryId),
      tx.object(args.auctionId),
      vecVecU8(tx, args.derivedKeys),
      tx.pure.vector('address', args.usedKeyServers),
      tx.object(CLOCK),
    ],
  });
  return tx;
}

export function buildSettle(args: {
  packageId: string;
  registryId: string;
  auctionId: string;
  awardId: string;
  coinType: string;
}): Transaction {
  const tx = new Transaction();
  tx.moveCall({
    target: `${args.packageId}::auction::settle`,
    typeArguments: [args.coinType],
    arguments: [
      tx.object(args.registryId),
      tx.object(args.auctionId),
      tx.object(args.awardId),
      tx.object(CLOCK),
    ],
  });
  return tx;
}

export function buildSlash(args: {
  packageId: string;
  registryId: string;
  auctionId: string;
  coinType: string;
}): Transaction {
  const tx = new Transaction();
  tx.moveCall({
    target: `${args.packageId}::auction::slash`,
    typeArguments: [args.coinType],
    arguments: [
      tx.object(args.registryId),
      tx.object(args.auctionId),
      tx.object(CLOCK),
    ],
  });
  return tx;
}
