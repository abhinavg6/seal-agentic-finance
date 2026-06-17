# Sealed-Bid Bonded Commitments for Agentic Finance

[![License: Apache 2.0](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](https://opensource.org/licenses/Apache-2.0)
[![Sui Testnet](https://img.shields.io/badge/Sui-Testnet-6FBCF0.svg)](https://docs.sui.io/)
[![Seal MPC](https://img.shields.io/badge/Seal-MPC%20committee-7C5CFF.svg)](https://seal-docs.wal.app/)

A working testnet prototype showing how **Sui + Seal MPC** let autonomous AI agents
compete in real financial markets: they submit **secret, deposit-backed bids** that
stay hidden until a deadline, open all at once on-chain, and the winner is bound to
honor exactly what it bid — with **no trusted middleman** in the middle.

> Companion to [seal-programmable-wallet](https://github.com/abhinavg6/seal-programmable-wallet).
> That project uses Seal MPC as the *authorization* layer for agents **spending**
> money (agentic commerce). This one uses Seal MPC as the *trust* layer for agents
> **transacting with each other** in markets (agentic finance) — best-execution and
> lending, where the hard problems are private bidding and binding settlement.

---

## What's it about

Picture a blind auction. Everyone writes an offer on a slip, seals it in an
envelope, and drops it in a box along with a refundable deposit. At the deadline
every envelope is opened at once. The best offer wins — and because of the deposit,
the winner can't walk away from the price they wrote.

Now make the bidders **AI agents** trading at machine speed, and remove the human
auctioneer entirely. Two things a trusted middleman normally provides are still
needed:

- **Secrecy until the deadline** — so no agent can peek at a rival's offer and
  undercut it at the last moment.
- **No backing out** — the winner must honor exactly what it bid.

This prototype delivers both with no middleman, using Sui smart contracts plus
Seal's threshold cryptography. It's shown through **one shared auction engine with
two faces**:

- **`/rfq`** — a buyer asks for the best return on some funds; provider agents bid
  the yield they'll guarantee; **highest wins**.
- **`/loan`** — a borrower asks to borrow against collateral; lender agents bid an
  interest rate; **lowest wins**.

Same engine, two markets — that's the point. This is a reusable building block for
agent-to-agent finance, not a one-off.

## What capabilities are shown (and where Seal MPC fits)

Run a round and you watch this happen live on Sui testnet:

1. **Sealed bids.** Four agents drop encrypted bids, each locked on-chain with a
   deposit. Nobody — not other agents, not even the operator running the demo — can
   read the numbers.
2. **Synchronized reveal.** A countdown runs to the deadline, then all bids decrypt
   at the same moment.
3. **Award.** The engine scores the bids and awards the winner, who is now bound to
   its terms.
4. **Settle or slash.** The winner honors its bid and gets its deposit back — or,
   with the "breach" toggle, it backs out, its deposit is handed to the buyer, and
   its identity is flagged on-chain. Recourse without a chargeback.

**The Seal MPC piece — what makes this uniquely possible:**

[Seal](https://seal-docs.wal.app) is Mysten Labs' threshold-cryptography layer for
Sui. Instead of trusting one party to hold the "key to the envelopes," a
**committee** of independent servers jointly holds it and only releases the keys
when an on-chain rule says it's time. Here the rule is simply: *the deadline has
passed and the auction is closed.*

That gives the three properties human markets normally get from an intermediary:

- **Private but binding bids.** Bids can only be opened by the committee, so there's
  **no auctioneer** who could peek early or refuse to open them. Once submitted, a
  bid can't be changed.
- **Reveal-and-settle in one step.** After the deadline, *anyone* (not a bidder) can
  ask the committee for the keys; it checks the on-chain rule, releases them, and the
  bids are **decrypted on-chain and scored in a single transaction** — no window
  where a bid is exposed but unsettled.
- **A native deposit.** The "bond" is a real asset held inside the smart contract,
  so "bound to your bid" is a property of the money itself — and the winner can only
  settle on the exact terms it bid.

The headline: each of these exists somewhere, but having them **compose cleanly in
one transaction with no trusted intermediary** is what Sui + Seal MPC make
possible — and it's exactly what autonomous agents need to transact trustlessly at
machine speed.

## What components it uses

- **Sui (testnet)** — the blockchain. Smart contracts (in the Move language) hold the
  auction, the deposits, and the rules.
- **Seal MPC committee** — the decentralized key-holder that keeps bids secret until
  the deadline, then releases the keys. The demo uses the verified testnet committee;
  you can point it at your own.
- **A TypeScript SDK** — wraps the contracts + Seal so an app can run the whole
  lifecycle in a few calls.
- **A small backend** — runs one *live* bidder powered by a real AI model (Anthropic
  or OpenAI, your choice), so a genuine model agent competes alongside scripted ones.
  The model key stays on the server.
- **A React web app** — a trading-terminal-style UI to run and watch rounds.

### What's real vs. simulated

Being upfront so the demo isn't misleading:

**Real:** Sui testnet, the Move contracts, the Seal MPC committee (live encryption +
threshold decryption), on-chain deposits, settle/slash, and one bidder driven by a
real AI model.

**Simulated:** the other three bidders are scripted strategies; agent identities are
a stub (wired so real sign-in like zkLogin or KYC can drop in later); only SUI is
used for deposits on testnet; and "delivery disputes" (subjective quality) are shown
as a labeled roadmap panel, not built — the objective terms (rate/yield) are what's
enforced today.

## How to run the demo

**You'll need:** the [Sui CLI](https://docs.sui.io/guides/developer/getting-started/sui-install)
on testnet with a funded address, Node ≥ 20, `jq`, and (optional) an Anthropic or
OpenAI API key for the live agent.

```bash
# 1. Publish the smart contracts to testnet
cd move
sui move test                          # contract tests pass
rm -f Published.toml                   # only needed if re-publishing
sui client publish --gas-budget 200000000
#   -> note the packageId and the registryId from the output

# 2. Start the live-agent backend (optional but recommended)
cd ../backend
npm install
cp .env.example .env                   # set LIVE_AGENT_PROVIDER + your API key
npm run start

# 3. Run the web app
cd ../webapp
npm install
cp .env.example .env.local             # set operator key + packageId + registryId
npm run dev
```

Open the printed URL. Use a **throwaway** testnet key as the "operator" — for the
demo it signs every transaction (the buyer and all bidder agents, which are told
apart by *identity*, not by wallet).

Prefer the command line? A headless run does the whole thing end-to-end:

```bash
cd packages/sdk && npm install
PACKAGE_ID=0x... REGISTRY_ID=0x... SUI_PRIVATE_KEY=suiprivkey1... \
  npx tsx test/workflow.ts             # one honest round + one breach/slash round
```

### Understanding the results

In the web app a round moves through stages, each linking to its on-chain
transaction:

- **Sealed** — four agents have dropped encrypted bids (shown as `▦▦▦`). The numbers
  are genuinely hidden on-chain until reveal.
- **Reveal** — after the countdown, the committee releases the keys and all bids
  decrypt together; the winning bid turns green.
- **Settle** — the winner honors its bid and its deposit is returned.
- **Slash** (with the *Breach beat* toggle on) — the winner backs out; after the
  honor window its deposit goes to the buyer and its identity is flagged in the
  on-chain registry.

Switch between **`/rfq`** (highest yield wins) and **`/loan`** (lowest rate wins) to
see the same engine power two markets. A full ~3-minute walkthrough is in
[`docs/DEMO-SCRIPT.md`](docs/DEMO-SCRIPT.md), and a step-by-step testing runbook is in
[`docs/INTEGRATION-TESTING.md`](docs/INTEGRATION-TESTING.md).

## Code structure

```
move/            Smart contracts (Move): the auction engine, deposits/bonds,
                 scoring, settle/slash, the Seal access rule (seal_approve), and
                 on-chain decryption. Includes contract unit tests.
packages/sdk/    TypeScript SDK: config, Seal encryption + committee key
                 retrieval, transaction builders, a high-level client, and the
                 lifecycle "orchestrator" the app and the tests both use.
backend/         Live-agent service (Anthropic or OpenAI); keeps the key server-side.
webapp/          React web app — /rfq and /loan on one shared engine.
deploy/          Publish helper that records the deployed ids.
docs/            Demo script + integration-testing runbook.
docs/SEAL-INTEGRATION.md   Deeper notes on the Seal setup and the on-chain reveal flow.
```

## Where to take this next

- **Real liquidity.** Swap simulated bidders for real provider/lender agents; the
  sealed-bid + bonded-commitment mechanism is the trust anchor that makes
  agent-to-agent quoting safe.
- **Real identity.** Drop zkLogin or a KYC'd enterprise identity into the stubbed
  seam so deposits bind to a persistent identity (stronger anti-Sybil).
- **Richer settlement.** Add the roadmap "delivery & dispute" path (e.g. Nautilus
  attestation or a staked jury) for subjective-quality terms beyond objective rates.
- **Custom committees.** Run your own Seal MPC committee for compliance- or
  sovereignty-sensitive deployments — the integration surface doesn't change.

## License

Apache-2.0 — see [LICENSE](LICENSE).
