// Seal MPC committee wiring. The committee is ONE logical key server, so the
// SDK threshold is 1 (the 3-of-5 is internal to the committee).

import { SealClient, SessionKey, DemType } from '@mysten/seal';
import type { Signer } from '@mysten/sui/cryptography';
import { fromHex } from '@mysten/bcs';
import type { SealedBidConfig } from './config.js';

// The Seal SDK expects a SealCompatibleClient (a client exposing `.core`).
// SuiGrpcClient satisfies this. We type it loosely to avoid cross-version drift.
type CompatibleClient = ConstructorParameters<typeof SealClient>[0]['suiClient'];

export function makeSealClient(
  suiClient: CompatibleClient,
  config: SealedBidConfig,
): SealClient {
  return new SealClient({
    suiClient,
    serverConfigs: [
      {
        objectId: config.seal.committeeObjectId,
        aggregatorUrl: config.seal.aggregatorUrl,
        weight: 1,
      },
    ],
    verifyKeyServers: false,
  });
}

/** Strip a leading 0x — Seal expects the identity as a bare hex string. */
export function bare(hex: string): string {
  return hex.startsWith('0x') ? hex.slice(2) : hex;
}

/**
 * Seal a bid value. Uses HMAC-CTR so the ciphertext can be decrypted ON-CHAIN by
 * the committee-derived keys (AES would not be on-chain decryptable). The bid is
 * bound to this auction (`id`) and this identity (`aad`) so it can't be replayed.
 */
export async function encryptBid(
  seal: SealClient,
  params: {
    packageId: string;
    auctionId: string;
    identity: Uint8Array;
    /** bcs(u64) plaintext bytes. */
    data: Uint8Array;
  },
): Promise<Uint8Array> {
  const { encryptedObject } = await seal.encrypt({
    threshold: 1,
    packageId: params.packageId,
    id: bare(params.auctionId),
    data: params.data,
    aad: params.identity,
    demType: DemType.Hmac256Ctr,
  });
  return encryptedObject;
}

/** Fetch the committee public key bytes (stored on the auction at creation). */
export async function committeePublicKey(
  seal: SealClient,
  committeeObjectId: string,
): Promise<Uint8Array> {
  const pks = await seal.getPublicKeys([committeeObjectId]);
  return pks[0].toBytes();
}

/** Create + sign a SessionKey for the package (gates committee key derivation). */
export async function createSessionKey(
  suiClient: CompatibleClient,
  signer: Signer,
  packageId: string,
  ttlMin = 10,
): Promise<SessionKey> {
  const sessionKey = await SessionKey.create({
    address: signer.toSuiAddress(),
    packageId,
    ttlMin,
    suiClient,
  });
  const message = sessionKey.getPersonalMessage();
  const { signature } = await signer.signPersonalMessage(message);
  await sessionKey.setPersonalMessageSignature(signature);
  return sessionKey;
}

export interface CommitteeKeys {
  /** Key-server object ids (addresses) that produced derived keys. */
  usedKeyServers: string[];
  /** Derived key bytes aligned with `usedKeyServers`. */
  derivedKeys: Uint8Array[];
}

/**
 * After the deadline, derive committee keys for an auction. The `txBytes` must
 * encode a call to `policy::seal_approve` (which passes only once Closed + past
 * the deadline), so this is the committee forcing the reveal — not a bidder.
 */
export async function deriveCommitteeKeys(
  seal: SealClient,
  params: { auctionId: string; txBytes: Uint8Array; sessionKey: SessionKey },
): Promise<CommitteeKeys> {
  const map = await seal.getDerivedKeys({
    id: bare(params.auctionId),
    txBytes: params.txBytes,
    sessionKey: params.sessionKey,
    threshold: 1,
  });
  const usedKeyServers: string[] = [];
  const derivedKeys: Uint8Array[] = [];
  for (const [serverId, dk] of map) {
    usedKeyServers.push(serverId);
    derivedKeys.push(fromHex(dk.toString()));
  }
  return { usedKeyServers, derivedKeys };
}
