# Sealed-Bid RFQ — webapp

Finance-grade React app for the `/rfq` surface. Trading-terminal aesthetic: dark,
high-density, tabular monospaced numerals, one accent carrying state
(sealed → revealed → won → slashed). It drives the **same orchestrator** the
headless workflow test uses (`runAuction` in `@sealed-bid/sdk`), so what you see
on screen is the real on-chain lifecycle, not a mock.

Typechecks clean against React 18 + the built SDK.

## What a run does (one click)

`Post request & run auction` executes the full workflow on testnet:

1. **create** the auction (committee config baked in),
2. **seal + submit** 4 agent bids — 3 scripted + 1 **live** (model call via the
   backend); each lands as a real `submit_encrypted_bid` tx,
3. **countdown** to the deadline, then **close**,
4. **reveal + award** — derives committee keys and decrypts every bid **on-chain**
   (`finalize_and_award`); the UI flips each lockbox open in sync,
5. **settle** (winner honors) or, with *Breach beat* on, **slash** after the honor
   window — bond to principal, identity marked.

Each step links to its tx on Suiscan. Bids stay hidden in the UI until the
on-chain reveal — mirroring the real guarantee.

## Run it

```bash
# 0. publish the Move package + run the backend first (see ../move, ../backend)
cd webapp
npm install
cp .env.example .env.local   # set VITE_OPERATOR_KEY, VITE_PACKAGE_ID, VITE_REGISTRY_ID
npm run dev
```

`.env.local`:
- `VITE_OPERATOR_KEY` — a **throwaway** funded testnet key. DEMO ONLY: it signs
  every tx (principal + agent bids, which are unique by *identity*, not address),
  so the run needs no wallet popups.
- `VITE_SUI_GRPC_URL=/grpc` — uses the Vite dev proxy (`vite.config.ts`) to avoid
  gRPC-web CORS against the public fullnode.
- `VITE_LIVE_BACKEND_URL` — the live-agent backend (`../backend`). If unreachable,
  the live agent falls back to a scripted-style bid so the run never stalls.

## Notes / seams

- **Identity** is a stub badge wired as a swappable provider (`zkLogin / KYC-ready`);
  the bond-to-identity binding is shown on each agent card and marked on slash.
- **Delivery & dispute** panel is present but disabled — objective terms enforced
  on-chain today; subjective delivery → adjudication (Nautilus / staked jury) is
  roadmap.
- `/loan` is the Week-4 config (same engine, min-rate scoring, SUI-vs-WAL).
- The gRPC tx-result shape can vary across `@mysten/sui` versions; the SDK's
  `findCreatedObjectId` / `getOwnedAwardId` scan common shapes — adjust if needed.
