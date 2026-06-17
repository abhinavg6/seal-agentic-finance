# Sealed-Bid Commitment Auction — Move package (Week 1)

Coin-generic Move package implementing the shared auction engine from the build
plan: `Auction`, `SealedBid`, `Award`, a purpose-built `BidRegistry`, a
proportional bond, objective scoring, and settle/slash.

**Week 1 scope:** bids are revealed in the clear and pinned by an on-chain hash
(`keccak256(bcs(value) || nonce)`). This proves the auction + bond + award +
slash + registry mechanics end to end. The Seal MPC committee path (on-chain
threshold decryption) replaces `reveal_bid` in Week 2 — the `ciphertext` field on
`SealedBid` already carries the Seal `EncryptedObject` bytes, so the lifecycle
does not change.

> **Not yet compiled in this environment.** The package was authored without a
> local `sui` toolchain (the sandbox couldn't fetch the binary). Run the build +
> test steps below on your machine; treat the first `sui move build` as the real
> compile check. The code targets Sui framework `testnet-v1.73.x`.

## Layout

```
sources/
  scoring.move      # pure objective ranking (max = RFQ yield, min = loan rate)
  registry.move     # BidRegistry: index, one-bid-per-identity, outcome trail, slash marks
  auction.move      # Auction / SealedBid / Award + full lifecycle + committee config
  policy.move       # seal_approve: the Seal MPC committee access gate (Week 2)
  seal_reveal.move  # encrypted-bid submission + on-chain threshold decryption (Week 2)
tests/
  auction_tests.move  # happy path, slash, loan surface, + guard tests (clear-text)
  policy_tests.move   # seal_approve gating (after-close approve / deny cases)
```

**Two reveal paths:** the Week-1 clear-text path (`submit_sealed_bid` +
`reveal_bid`, hash-pinned) for local mechanism tests, and the Week-2 Seal MPC
path (`seal_reveal::submit_encrypted_bid` + `finalize_and_award`, on-chain
threshold decryption) which the demo runs. See `../docs/SEAL-INTEGRATION.md` for the
dependency/address setup and the SDK flow. The Seal-dependent on-chain decryption
is validated by a TypeScript integration test in Week 3 (real EncryptedObjects).

## Build & test

```bash
# from this directory
sui move build
sui move test
```

If `sui move build` reports a framework version mismatch, set `rev` in
`Move.toml` to match your CLI: run `sui --version`, then use the corresponding
`framework/testnet` tag (or pin e.g. `rev = "testnet-v1.73.1"`).

Expected tests:
- `test_bond_required_formula` — bond = notional × risk_bps / 10 000
- `test_rfq_happy_path` — highest yield wins; losers refunded; winner settles, bond returned
- `test_slash_on_renege` — past the honor window the bond slashes to the principal; identity marked
- `test_loan_lowest_rate_wins` — same engine, min-rate scoring
- `test_double_bid_rejected`, `test_wrong_bond_rejected`, `test_tampered_reveal_rejected`, `test_bid_after_deadline_rejected`

## Deploy to testnet

```bash
sui client active-env            # ensure: testnet (sui client new-env --alias testnet --rpc https://fullnode.testnet.sui.io:443)
sui client faucet                # fund the active address
sui move build
sui client publish --gas-budget 200000000
```

`publish` runs the module initializer `registry::init`, which creates and shares
the canonical `BidRegistry`. From the publish output capture:
- the **package id**
- the shared **BidRegistry object id** (from created objects / the `RegistryCreated` event)

Write both into `../deploy/config.json` (see `../deploy/publish.sh`). The SDK and
webapp read all ids from there.

## Lifecycle (entry points)

| Step | Function | Who |
|---|---|---|
| Open | `create_auction<T>(registry, ask, scoring_id, deadline_ms, honor_window_ms, notional, risk_bps, key_servers, public_keys, seal_threshold, clock, ctx) -> ID` | principal |
| Bid (Seal) | `seal_reveal::submit_encrypted_bid<T>(registry, auction, identity, ciphertext, bond, clock, ctx)` | provider agent |
| Bid (clear, tests) | `submit_sealed_bid<T>(registry, auction, identity, ciphertext, bid_hash, bond, clock, ctx)` | provider agent |
| Close | `close<T>(auction, registry, clock)` | anyone, after deadline |
| Reveal+Award (Seal) | `seal_reveal::finalize_and_award<T>(registry, auction, derived_keys, used_key_servers, clock, ctx)` — committee-decrypts on-chain, scores, mints `Award` | keeper / principal agent (not a bidder) |
| Reveal (clear, tests) | `reveal_bid<T>(auction, identity, value, nonce, clock)` then `award<T>(...)` | anyone |
| Settle | `settle<T>(registry, auction, award: Award<T>, clock, ctx)` — capability-gated to bid terms | winner, within honor window |
| Slash | `slash<T>(registry, auction, clock, ctx)` — bond → principal, identity marked | anyone, after honor window |

The Seal MPC committee gate is `policy::seal_approve<T>(id, auction, clock)`.
For the decentralized committee, `key_servers`/`public_keys` carry one logical
key server and `seal_threshold = 1`.

`scoring_id`: `0` = highest yield (RFQ), `1` = lowest rate (loan).
Bond is sized on the **public notional**, never the sealed bid.
`Award` carries `winning_value`, so the winner can only settle on what it bid.
