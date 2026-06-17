# Seal MPC integration (Week 2)

How the sealed-bid auction uses the Seal **decentralized (MPC committee)** key
server for sealed-but-binding bids with on-chain threshold decryption — and the
exact setup steps to build, publish, and run it on testnet.

## Modules added

| Module | Role | Depends on Seal? |
|---|---|---|
| `policy.move` | `seal_approve<T>(id, auction, clock)` — the committee's access gate: approves key derivation only when `id == auction id`, `clock >= deadline`, and status `Closed`. | No |
| `seal_reveal.move` | `submit_encrypted_bid` (validates the EncryptedObject targets this auction + committee) and `finalize_reveal` / `finalize_and_award` (on-chain threshold decryption via `seal::bf_hmac_encryption`). | Yes |
| `auction.move` | Now stores the committee config (`key_servers`, `public_keys`, `seal_threshold`) and exposes package hooks for decryption. | No |

The Week-1 clear-text path (`auction::submit_sealed_bid` + `reveal_bid`) is still
present for local mechanism tests; the **demo runs the Seal path**.

## Testnet committee constants

- Committee key-server object id: `0xb012378c9f3799fb5b1a7083da74a4069e3c3f1c93de0b27212a5799ce1e1e98`
- Aggregator URL: `https://seal-aggregator-testnet.mystenlabs.com`
- 3-of-5 threshold **internal to the committee** → SDK treats it as **one logical
  key server**, so `threshold: 1` everywhere in the SDK and `seal_threshold = 1`
  on the auction.

## Build / publish setup (the one fiddly part)

`Move.toml` pulls Seal from source so `sui move build && sui move test` work
locally with `seal = "0x0"`. To **publish and call the already-deployed testnet
Seal package**, you must point the `seal` named address at the on-chain package
and give the dependency a `published-at`:

1. Get the testnet Seal package id (`SEAL_PACKAGE_ID`) from the Seal docs'
   published package-ids list (`https://seal-docs.wal.app/UsingSeal` → on-chain
   decryption section). Record it in `deploy/config.json` (`seal.sealPackageId`).
2. In this package's `Move.toml`, set `[addresses] seal = "0x<SEAL_PACKAGE_ID>"`.
3. Ensure the Seal dependency resolves with a `published-at = "0x<SEAL_PACKAGE_ID>"`.
   Either pin `rev` to the testnet release tag whose `Move.toml` already carries
   the testnet `published-at`, or add a local override dependency that does.
4. `sui move build` then `sui client publish`. Capture this package's id; it is
   the `package_id` used in Seal encryption (`seal_approve` lives here).

> Why this matters: the EncryptedObject records the `package_id` it was sealed
> under. `submit_encrypted_bid` asserts it equals `@sealed_bid_auction`, and
> `verify_derived_keys` is called with that same package id. They must all be the
> deployed id.

## Create an auction with the committee config

At `create_auction`, pass the committee as the one logical key server:

```ts
// fetch the committee public key once at app init
const pubKeys = await sealClient.getPublicKeys([COMMITTEE_OBJECT_ID]); // -> [pk]
tx.moveCall({
  target: `${PKG}::auction::create_auction`,
  typeArguments: ["0x2::sui::SUI"],
  arguments: [
    registry, ask, scoringId, deadlineMs, honorWindowMs, notional, riskBps,
    tx.pure.vector("address", [COMMITTEE_OBJECT_ID]),   // key_servers
    tx.pure.vector("vector<u8>", [pkBytes]),            // public_keys
    tx.pure.u8(1),                                      // seal_threshold
    clock,
  ],
});
```

## Bid: seal the value, submit the EncryptedObject

The plaintext is a bcs-encoded `u64` (yield/rate in bps). Use **HMAC-CTR** so the
value can be decrypted on-chain, bind it to the auction (`id`) and the bidder
(`aad = identity`), and `threshold: 1`.

```ts
const data = bcs.u64().serialize(bidBps).toBytes();
const { encryptedObject } = await sealClient.encrypt({
  threshold: 1,
  packageId: PKG,
  id: auctionId,          // key-id namespace [PKG][auctionId]
  data,
  aad: identityBytes,     // binds the bid to this identity (anti-replay)
  // select HMAC-CTR DEM (confirm the exact field name in your @mysten/seal version)
});

tx.moveCall({
  target: `${PKG}::seal_reveal::submit_encrypted_bid`,
  typeArguments: ["0x2::sui::SUI"],
  arguments: [registry, auction, tx.pure.vector("u8", identityBytes),
              tx.pure.vector("u8", encryptedObject), bondCoin, clock],
});
```

`submit_encrypted_bid` parses the EncryptedObject and asserts `id`, `package_id`,
`services` (== committee), `threshold`, and `aad` (== identity) before accepting
the bid — so a bidder can't seal to a key server it controls and peek early.

## Reveal: committee derives keys, anyone finalizes on-chain

After the deadline, `policy::seal_approve` passes, so the committee will derive
keys. A keeper or the principal's agent (NOT a bidder) does:

```ts
// 1) build the seal_approve tx (key servers dry-run this)
const approveTx = new Transaction();
approveTx.moveCall({
  target: `${PKG}::policy::seal_approve`,
  typeArguments: ["0x2::sui::SUI"],
  arguments: [approveTx.pure.vector("u8", fromHex(auctionId)), auction, clock],
});
const txBytes = await approveTx.build({ client: suiClient, onlyTransactionKind: true });

// 2) get committee-derived keys (one logical key)
const derived = await sealClient.getDerivedKeys({ id: auctionId, txBytes, sessionKey, threshold: 1 });
//    derived: Map<keyServerObjectId, derivedKeyBytes>

// 3) decrypt + score on-chain, atomically
const finalize = new Transaction();
finalize.moveCall({
  target: `${PKG}::seal_reveal::finalize_and_award`,
  typeArguments: ["0x2::sui::SUI"],
  arguments: [
    registry, auction,
    finalize.pure.vector("vector<u8>", [...derived.values()]),     // derived_keys
    finalize.pure.vector("address", [...derived.keys()]),          // used_key_servers
    clock,
  ],
});
```

`finalize_reveal` verifies the derived keys against the committee public keys for
`(package_id, auctionId)`, decrypts every bid with `bf_hmac_encryption::decrypt`,
parses each plaintext as a `u64`, and sets the revealed value. `award` then
scores and mints the `Award`. No bidder participates.

## What's tested where

- `policy_tests.move` — the `seal_approve` gate (approves after close; denies
  before deadline; denies wrong identity). No crypto needed; runs in `sui move test`.
- **On-chain decryption** needs real EncryptedObjects, so it is validated by a
  **TypeScript integration test** (Week 3): encrypt with `@mysten/seal` against
  the testnet committee, submit, advance past the deadline, `getDerivedKeys`,
  `finalize_and_award`, assert the on-chain revealed values + winner. (This mirrors
  how Seal's own `voting.move` relies on seal-cli-generated vectors rather than a
  pure-Move crypto test.)

## Honest limits (carry into the demo)

- **Forward access control only** — Seal can't retract already-decrypted
  plaintext. Mitigated by minting bids sealed; nothing is decrypted pre-reveal.
- **Liveness** — the committee + aggregator must be available; the MPC committee
  removes single-server fragility but is still an operational dependency.
- **Testnet key servers** carry no SLA / key-persistence guarantee.
