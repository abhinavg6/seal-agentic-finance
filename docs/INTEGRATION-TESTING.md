# Integration testing runbook (testnet)

Work top to bottom. Each phase has a **✓ gate** (what success looks like) and a
**⚠ if it fails** note. Paths are relative to the repo root `sealed-bid-auction/`.

---

## Phase 0 — Toolchain & testnet account

```bash
sui --version                      # you built Move already; just confirm
sui client active-env              # must be 'testnet'; if not:
#   sui client new-env --alias testnet --rpc https://fullnode.testnet.sui.io:443
#   sui client switch --env testnet
sui client active-address
sui client faucet                  # fund the active address (repeat if needed)
sui client gas                     # confirm you have several SUI
```

You'll use this address as the **operator** (it signs everything: the principal
plus all agent bids, which are unique by *identity*, not address). Make sure it
has enough SUI for gas **plus 4 bonds per run** (bond = notional × risk; with the
defaults that's ~0.01–0.015 SUI each — small, but the faucet gives plenty).

Export its private key for the SDK/tests:
```bash
sui keytool list
sui keytool export --key-identity <your-address>   # prints suiprivkey1...
```

**✓ gate:** `active-env = testnet`, address funded, you have the `suiprivkey1…`.

---

## Phase 1 — Publish the Move package

```bash
cd move
sui move test          # all clear-text + policy tests pass (you've seen this)
sui move build
```

Publish (the module initializer creates + shares the `BidRegistry` automatically):

```bash
sui client publish --gas-budget 200000000
```

From the output capture two ids:
- **packageId** — the published package (the `seal_approve` policy lives here; it
  is also the Seal encryption `packageId`).
- **registryId** — the created shared object of type `…::registry::BidRegistry`
  (also emitted as the `RegistryCreated` event).

Or automate (needs `jq`):
```bash
cd ../deploy && GAS_BUDGET=200000000 ./publish.sh   # writes deploy/config.json
```

**✓ gate:** you have `packageId` and `registryId`.

**⚠ if publish errors on the `seal` dependency being unpublished:** the new
package manager normally resolves Seal's testnet address automatically. If it
doesn't, set `seal`'s address + `published-at` to the testnet `SEAL_PACKAGE_ID`
(from the Seal docs' on-chain-decryption package-id list) per
`SEAL-INTEGRATION.md`, then re-publish.

---

## Phase 2 — Live-agent backend

```bash
cd backend
npm install
cp .env.example .env
#   set LIVE_AGENT_PROVIDER=anthropic (or openai) and the matching API key
npm run start
```

In another shell:
```bash
curl -s localhost:8787/health        # {"ok":true,"provider":"anthropic","model":...}
curl -s localhost:8787/agent/bid -H 'content-type: application/json' \
  -d '{"scoringId":0,"objective":"highest-yield","referenceBps":550}'
#   -> {"valueBps":<int>,"rationale":"...","source":"live"}
```

**✓ gate:** `/agent/bid` returns a numeric `valueBps`.

**⚠ if it returns `source:"fallback"`:** the model call failed (key/model name).
Fix the key/`ANTHROPIC_MODEL`/`OPENAI_MODEL`. The demo still runs (fallback bid),
but you want a real `source:"live"` for the headline.

---

## Phase 3 — Headless workflow test (the real on-chain proof)

This is the most important step — it exercises the entire flow on testnet without
the browser, so any chain/Seal issue surfaces in plain logs.

```bash
cd packages/sdk
npm install
export SUI_PRIVATE_KEY=suiprivkey1...
export PACKAGE_ID=0x...        # from Phase 1
export REGISTRY_ID=0x...
export LIVE_BACKEND_URL=http://localhost:8787

# A) single auction, on-chain decrypt:
npm run integration

# B) full workflow: settle run + breach/slash run, scripted + live agents:
npx tsx test/workflow.ts
```

Watch the log: create → 4 sealed bids → countdown → close → **deriving committee
keys + decrypting on-chain** → winner → settle (run 1) / slash (run 2).

**✓ gate:** `finalize_and_award` does not abort and you see a winner + settle/slash
digests. That is the end-to-end proof that bids were decrypted on-chain by the
committee — the thing Move unit tests can't cover.

**⚠ likely snags (and fixes):**
- **`could not find created Auction object id`** — the gRPC tx-result shape differs
  on your `@mysten/sui` version. Run with the raw dump and send it to me; it's a
  one-line tweak to `findCreatedObjectId` in `src/client.ts`.
- **Seal `NoAccess` / `InvalidParameter` on reveal** — state-propagation lag: the
  committee's full nodes haven't indexed `close` yet. Re-run; if it's consistent,
  I'll add a short retry/delay in `revealAndAward` (known Seal gotcha — see the
  "InvalidParameter… wait a few seconds" note in the Seal docs).
- **Insufficient gas/bond** — faucet again.

---

## Phase 4 — Webapp

```bash
cd webapp
npm install
cp .env.example .env.local
#   VITE_OPERATOR_KEY=suiprivkey1...   (same funded key)
#   VITE_PACKAGE_ID=0x...   VITE_REGISTRY_ID=0x...
#   VITE_SUI_GRPC_URL=/grpc            (uses the dev proxy -> avoids CORS)
#   VITE_LIVE_BACKEND_URL=http://localhost:8787
npm run dev
```

Open the printed URL. On **/rfq**, click **Post request & run auction** and watch:
sealed lockboxes → countdown → synchronized reveal flip → green winner → settle.
Switch to **/loan** and run it. Toggle **Breach beat** and run again to see the
slash (red card, bond to principal, identity marked).

**✓ gate:** a full run completes on screen with tx links resolving on Suiscan.

**⚠ if the browser console shows a gRPC/CORS error:** confirm
`VITE_SUI_GRPC_URL=/grpc` and that the Vite dev proxy in `vite.config.ts` is
active (restart `npm run dev`).

---

## Phase 5 — Dry-run the demo

Run through `docs/DEMO-SCRIPT.md` end to end with short deadlines (~20s) and the
live agent on. Time it to ~3 minutes.

---

## Quick reference — env vars

| Where | Vars |
|---|---|
| backend `.env` | `LIVE_AGENT_PROVIDER`, `ANTHROPIC_API_KEY`/`OPENAI_API_KEY`, `ANTHROPIC_MODEL`/`OPENAI_MODEL`, `PORT` |
| sdk (shell) | `SUI_PRIVATE_KEY`, `PACKAGE_ID`, `REGISTRY_ID`, `LIVE_BACKEND_URL` |
| webapp `.env.local` | `VITE_OPERATOR_KEY`, `VITE_PACKAGE_ID`, `VITE_REGISTRY_ID`, `VITE_SUI_GRPC_URL=/grpc`, `VITE_LIVE_BACKEND_URL`, `VITE_LOAN_BOND_COIN` (optional) |

Keep `/loan` bond coin = SUI for the first pass; switch `VITE_LOAN_BOND_COIN` to
the testnet WAL type only once you've confirmed it and funded WAL.
```
