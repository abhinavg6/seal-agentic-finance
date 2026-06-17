// DEMO operator: one keypair signs every on-chain tx (principal + agent bids,
// which are unique by IDENTITY, not address). Throwaway testnet key only.

import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { SuiGrpcClient } from '@mysten/sui/grpc';
import { AuctionClient } from '@sealed-bid/sdk';

export interface OperatorEnv {
  operatorKey: string;
  packageId: string;
  registryId: string;
  grpcUrl: string;
  liveBackendUrl: string;
  /** Bond coin type for /loan. Defaults to SUI (testable); set to WAL once the
   *  testnet WAL coin type is confirmed to exercise the SUI-vs-WAL path. */
  loanBondCoin: string;
}

const SUI = '0x2::sui::SUI';

export function readEnv(): OperatorEnv {
  const e = import.meta.env;
  return {
    operatorKey: e.VITE_OPERATOR_KEY ?? '',
    packageId: e.VITE_PACKAGE_ID ?? '0x0',
    registryId: e.VITE_REGISTRY_ID ?? '0x0',
    grpcUrl: e.VITE_SUI_GRPC_URL ?? 'https://fullnode.testnet.sui.io:443',
    liveBackendUrl: e.VITE_LIVE_BACKEND_URL ?? 'http://localhost:8787',
    loanBondCoin: e.VITE_LOAN_BOND_COIN ?? SUI,
  };
}

export function makeClient(env: OperatorEnv): { client: AuctionClient; address: string } {
  const signer = Ed25519Keypair.fromSecretKey(env.operatorKey);
  const sui = new SuiGrpcClient({ network: 'testnet', baseUrl: env.grpcUrl });
  const client = new AuctionClient({
    signer,
    sui,
    config: { packageId: env.packageId, registryId: env.registryId },
  });
  return { client, address: signer.toSuiAddress() };
}
