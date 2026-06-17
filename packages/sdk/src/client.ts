// High-level client orchestrating the auction lifecycle over gRPC + Seal.

import { SuiGrpcClient } from '@mysten/sui/grpc';
import { Transaction } from '@mysten/sui/transactions';
import type { Signer } from '@mysten/sui/cryptography';
import { bcs } from '@mysten/sui/bcs';
import { fromHex } from '@mysten/bcs';
import { SealClient } from '@mysten/seal';
import { loadConfig, type SealedBidConfig } from './config.js';
import {
  makeSealClient,
  encryptBid,
  committeePublicKey,
  createSessionKey,
  deriveCommitteeKeys,
  bare,
} from './seal.js';
import {
  buildCreateAuction,
  buildSubmitEncryptedBid,
  buildClose,
  buildSealApprove,
  buildFinalizeAndAward,
  buildSettle,
  buildSlash,
} from './ptb.js';
import {
  type CreateAuctionParams,
  type SealedBidInput,
  bondRequired,
  encodeAsk,
} from './types.js';

export interface AuctionClientOptions {
  signer: Signer;
  config?: Partial<SealedBidConfig>;
  sui?: SuiGrpcClient;
}

export interface ExecResult {
  digest: string;
  raw: any;
}

export class AuctionClient {
  readonly sui: SuiGrpcClient;
  readonly seal: SealClient;
  readonly signer: Signer;
  readonly config: SealedBidConfig;
  private committeePk?: Uint8Array;

  constructor(opts: AuctionClientOptions) {
    this.config = loadConfig(opts.config);
    this.signer = opts.signer;
    this.sui =
      opts.sui ??
      new SuiGrpcClient({
        network: 'testnet',
        baseUrl: this.config.endpoints.fullnodeGrpc,
      });
    this.seal = makeSealClient(this.sui, this.config);
  }

  async getCommitteePublicKey(): Promise<Uint8Array> {
    if (!this.committeePk) {
      this.committeePk = await committeePublicKey(
        this.seal,
        this.config.seal.committeeObjectId,
      );
    }
    return this.committeePk;
  }

  /** Create + share an auction with the committee config baked in. */
  async createAuction(
    params: CreateAuctionParams,
  ): Promise<{ digest: string; auctionId: string }> {
    const pk = await this.getCommitteePublicKey();
    const tx = buildCreateAuction({
      packageId: this.config.packageId,
      registryId: this.config.registryId,
      coinType: params.coinType,
      ask: encodeAsk(params.ask),
      scoringId: params.scoringId,
      deadlineMs: params.deadlineMs,
      honorWindowMs: params.honorWindowMs,
      notional: params.notional,
      riskBps: params.riskBps,
      keyServers: [this.config.seal.committeeObjectId],
      publicKeys: [pk],
      sealThreshold: this.config.seal.sdkThreshold,
    });
    const res = await this.exec(tx);
    const auctionId = findCreatedObjectId(
      res.raw,
      `${this.config.packageId}::auction::Auction<${params.coinType}>`,
    );
    if (!auctionId) throw new Error('could not find created Auction object id in tx result');
    return { digest: res.digest, auctionId };
  }

  /** Seal a bid value and submit it as an encrypted bid with a proportional bond. */
  async submitBid(
    input: SealedBidInput,
    opts: { coinType: string; notional: bigint; riskBps: number },
  ): Promise<string> {
    const data = bcs.u64().serialize(input.valueBps).toBytes();
    const ciphertext = await encryptBid(this.seal, {
      packageId: this.config.packageId,
      auctionId: input.auctionId,
      identity: input.identity,
      data,
    });
    const tx = buildSubmitEncryptedBid({
      packageId: this.config.packageId,
      registryId: this.config.registryId,
      auctionId: input.auctionId,
      coinType: opts.coinType,
      identity: input.identity,
      ciphertext,
      bondAmount: bondRequired(opts.notional, opts.riskBps),
    });
    return (await this.exec(tx)).digest;
  }

  async close(auctionId: string, coinType: string): Promise<string> {
    const tx = buildClose({
      packageId: this.config.packageId,
      registryId: this.config.registryId,
      auctionId,
      coinType,
    });
    return (await this.exec(tx)).digest;
  }

  /**
   * The committee-driven reveal. Builds a seal_approve tx, derives committee keys
   * (only possible now that the deadline passed + auction is Closed), then
   * decrypts every bid on-chain and awards — all without any bidder cooperating.
   */
  async revealAndAward(
    auctionId: string,
    coinType: string,
  ): Promise<{ digest: string; awardId?: string }> {
    const idBytes = fromHex(bare(auctionId));
    const approveTx = buildSealApprove({
      packageId: this.config.packageId,
      auctionId,
      coinType,
      idBytes,
    });
    const txBytes = await approveTx.build({ client: this.sui, onlyTransactionKind: true });
    const sessionKey = await createSessionKey(this.sui, this.signer, this.config.packageId);
    const { usedKeyServers, derivedKeys } = await deriveCommitteeKeys(this.seal, {
      auctionId,
      txBytes,
      sessionKey,
    });
    const tx = buildFinalizeAndAward({
      packageId: this.config.packageId,
      registryId: this.config.registryId,
      auctionId,
      coinType,
      derivedKeys,
      usedKeyServers,
    });
    const res = await this.exec(tx);
    // The Award is created in THIS tx — grab its id so settle uses the right one
    // (the operator may own stale Awards from prior runs / slashes).
    const awardId = findCreatedObjectId(
      res.raw,
      `${this.config.packageId}::auction::Award<${coinType}>`,
    );
    return { digest: res.digest, awardId };
  }

  async settle(auctionId: string, awardId: string, coinType: string): Promise<string> {
    const tx = buildSettle({
      packageId: this.config.packageId,
      registryId: this.config.registryId,
      auctionId,
      awardId,
      coinType,
    });
    return (await this.exec(tx)).digest;
  }

  async slash(auctionId: string, coinType: string): Promise<string> {
    const tx = buildSlash({
      packageId: this.config.packageId,
      registryId: this.config.registryId,
      auctionId,
      coinType,
    });
    return (await this.exec(tx)).digest;
  }

  /** Find the operator-owned `Award<T>` object id for settling. */
  async getOwnedAwardId(coinType: string): Promise<string | undefined> {
    const awardType = `${this.config.packageId}::auction::Award<${coinType}>`;
    const res: any = await this.sui.listOwnedObjects({
      owner: this.signer.toSuiAddress(),
      type: awardType,
    });
    const list: any[] = res?.objects ?? [];
    for (const o of list) {
      if (o.objectId && (!o.type || String(o.type).includes('::auction::Award'))) {
        return o.objectId;
      }
    }
    return undefined;
  }

  /** Raw object read (basic metadata: objectId, version, type, owner). */
  async getObjectRaw(objectId: string): Promise<any> {
    return this.sui.getObject({ objectId });
  }

  private async exec(tx: Transaction): Promise<ExecResult> {
    const res: any = await this.sui.signAndExecuteTransaction({
      transaction: tx,
      signer: this.signer,
      include: { effects: true, objectTypes: true },
    });
    // sui 2.x wraps the result: { $kind, Transaction | FailedTransaction }
    const inner = res.Transaction ?? res.FailedTransaction ?? res;
    const status = inner?.effects?.status;
    if (res.$kind === 'FailedTransaction' || status?.success === false) {
      throw new Error(
        `tx failed (digest ${inner?.digest}): ${JSON.stringify(status?.error ?? res.$kind)}`,
      );
    }
    // Wait for finality before the next tx builds, so it sees the updated gas /
    // owned-object versions. Without this, rapid sequential txs hit
    // "object version unavailable for consumption".
    if (inner?.digest) {
      try {
        await this.sui.waitForTransaction({ digest: inner.digest });
      } catch {
        /* best-effort; finality wait is an optimization */
      }
    }
    return { digest: inner?.digest, raw: inner };
  }
}

/**
 * Extract a created object id of a given type from a sui 2.x tx result.
 * `raw` is the inner `Transaction` (with `effects.changedObjects` + `objectTypes`
 * map), as returned by `exec` when called with `include: { effects, objectTypes }`.
 */
export function findCreatedObjectId(raw: any, objectType: string): string | undefined {
  const changed: any[] = raw?.effects?.changedObjects ?? [];
  const types: Record<string, string> = raw?.objectTypes ?? {};
  const created = changed.filter((c) => c.idOperation === 'Created');
  // exact type match first
  for (const c of created) if (types[c.objectId] === objectType) return c.objectId;
  // fallback: match the `pkg::module::Struct` base, ignoring type arguments
  const base = objectType.split('<')[0];
  for (const c of created) {
    const t = types[c.objectId] ?? '';
    if (t.split('<')[0] === base) return c.objectId;
  }
  return undefined;
}
