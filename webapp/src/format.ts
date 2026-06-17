export const bpsToPct = (bps: bigint | number): string =>
  `${(Number(bps) / 100).toFixed(2)}%`;

export const mistToSui = (mist: bigint): string =>
  `${(Number(mist) / 1e9).toLocaleString(undefined, { maximumFractionDigits: 4 })} SUI`;

export const short = (s: string, n = 6): string =>
  s.length > 2 * n + 2 ? `${s.slice(0, n + 2)}…${s.slice(-n)}` : s;

export const explorerTx = (digest: string): string =>
  `https://suiscan.xyz/testnet/tx/${digest}`;
