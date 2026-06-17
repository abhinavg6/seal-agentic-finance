// Central config for the Sealed-Bid Auction SDK (testnet).
//
// Verified constants come from the Seal docs (June 2026). `packageId` /
// `registryId` are filled in after `deploy/publish.sh` runs; until then they
// default to 0x0 and must be overridden via env or `loadConfig`.

export interface SealedBidConfig {
  network: 'testnet';
  /** Published package id of `sealed_bid_auction` (has the seal_approve policy). */
  packageId: string;
  /** Shared BidRegistry object id. */
  registryId: string;
  endpoints: {
    /** gRPC fullnode (we use gRPC, not JSON-RPC). */
    fullnodeGrpc: string;
    graphql: string;
    faucet: string;
  };
  seal: {
    /** Decentralized (MPC committee) key-server object id — one logical server. */
    committeeObjectId: string;
    aggregatorUrl: string;
    /** SDK-level threshold; the 3-of-5 is internal to the committee, so this is 1. */
    sdkThreshold: number;
  };
  coins: {
    SUI: string;
    /** WAL testnet coin type — confirm before using /loan. */
    WAL: string;
  };
}

// Isomorphic env read — `process` is undefined in the browser, so guard it.
// (In the webapp, ids are passed explicitly to AuctionClient; this just supplies
// Node-side defaults without crashing on import in a Vite bundle.)
function env(key: string): string | undefined {
  return typeof process !== 'undefined' && process.env ? process.env[key] : undefined;
}

export const DEFAULT_CONFIG: SealedBidConfig = {
  network: 'testnet',
  packageId: env('PACKAGE_ID') ?? '0x0',
  registryId: env('REGISTRY_ID') ?? '0x0',
  endpoints: {
    fullnodeGrpc: env('SUI_GRPC_URL') ?? 'https://fullnode.testnet.sui.io:443',
    graphql: 'https://graphql.testnet.sui.io/graphql',
    faucet: 'https://faucet.testnet.sui.io/v2/gas',
  },
  seal: {
    committeeObjectId:
      '0xb012378c9f3799fb5b1a7083da74a4069e3c3f1c93de0b27212a5799ce1e1e98',
    aggregatorUrl: 'https://seal-aggregator-testnet.mystenlabs.com',
    sdkThreshold: 1,
  },
  coins: {
    SUI: '0x2::sui::SUI',
    WAL: env('WAL_COIN_TYPE') ?? '0x0::wal::WAL',
  },
};

/** Merge a partial override (e.g. parsed from deploy/config.json) over defaults. */
export function loadConfig(overrides?: Partial<SealedBidConfig>): SealedBidConfig {
  return {
    ...DEFAULT_CONFIG,
    ...overrides,
    endpoints: { ...DEFAULT_CONFIG.endpoints, ...overrides?.endpoints },
    seal: { ...DEFAULT_CONFIG.seal, ...overrides?.seal },
    coins: { ...DEFAULT_CONFIG.coins, ...overrides?.coins },
  };
}
