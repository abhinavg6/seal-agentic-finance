# @sealed-bid/sdk

TypeScript SDK for the Sealed-Bid Commitment Auction on Sui testnet, wired to the
Seal **MPC committee** for sealed-but-binding bids with on-chain threshold
decryption. Node reads/execution go over **gRPC** (`SuiGrpcClient`), not JSON-RPC.

Typechecks clean against `@mysten/seal`, `@mysten/sui`, `@mysten/bcs`.

## Layout

```
src/
  config.ts      # testnet constants (committee id, aggregator, gRPC/GraphQL) + overrides
  types.ts       # Ask schemas (RFQ/Loan), ScoringId, bond formula, BCS ask encode/decode
  seal.ts        # SealClient setup, encryptBid (HMAC-CTR + aad), SessionKey, deriveCommitteeKeys
  ptb.ts         # transaction builders for every entry point (exact Move arg order)
  client.ts      # AuctionClient: create / submit / close / revealAndAward / settle / slash
  strategies.ts  # scripted bidder strategies (deterministic headline run)
  liveAgent.ts   # client for the live model agent (timeout + clamp + fallback)
test/
  integration.ts # end-to-end Seal test on testnet (encrypt -> submit -> finalize)
```

## The reveal, in code

`revealAndAward()` is the committee-driven reveal the demo hinges on:

1. build a `policy::seal_approve` tx and serialize it (`onlyTransactionKind`);
2. `getDerivedKeys({ threshold: 1 })` — the committee derives keys only because
   `seal_approve` now passes (deadline reached + Closed). One logical key server.
3. `finalize_and_award(derivedKeys, usedKeyServers)` — decrypts every bid
   **on-chain** and awards, atomically. No bidder participates.

Encryption uses `DemType.Hmac256Ctr` (required for on-chain decryption) with
`aad = identity` so a sealed bid can't be replayed by another identity.

## Run the integration test (testnet)

```bash
npm install
cp .env.example .env   # fill SUI_PRIVATE_KEY, PACKAGE_ID, REGISTRY_ID
npm run integration
```

It creates an RFQ auction, seals and submits three bids (unique by identity),
waits past the deadline, closes, runs the committee reveal, and reads back the
winner. If `finalize_and_award` does not abort, the on-chain decryption worked —
this is the end-to-end proof that complements the Move `policy_tests`.

> The gRPC tx-result shape can vary across `@mysten/sui` versions; `findCreatedObjectId`
> in `client.ts` and the `getObject` read in the test scan the common shapes —
> adjust if your installed version differs.

## Live agent

The live bidder calls the backend in `../../backend` (provider configurable:
Anthropic or OpenAI). The model key stays on the backend; `liveAgent.ts` clamps
the returned bid and falls back to a scripted-style number on timeout so the
headline run never stalls.
