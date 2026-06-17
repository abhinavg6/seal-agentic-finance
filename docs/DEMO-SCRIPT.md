# Demo script — ≈3 minutes

The one line to leave in the room: **Sui is where autonomous agents do real,
trustworthy finance.** The hook is *composition* — private bidding **and** binding
settlement, composed in one transaction, with no trusted intermediary.

Setup before you start: Move package published; backend running; webapp on
`/rfq`; operator key funded. Keep deadlines short (~20s) and the live agent on.

---

### 0 · Frame the gap (20s)
> "Two agents want to transact at machine speed. The provider can quote a great
> number and then back out, last-look, or front-run once the quote is visible.
> Human markets fix this with intermediaries — escrow, RFQ desks — that don't
> scale to machine speed. Agents need two things natively: **hidden-but-binding
> bids**, and **no ability to renege**."

### 1 · RFQ — seal, reveal, bond (70s)
On `/rfq`, request best yield on 1 SUI, click **Post request & run auction**.

- **Sealing.** Four agents (three scripted + one **live** model agent — point at
  the `live` badge) drop bids. Each lockbox shows `▦▦▦` — *"no agent can see
  another's number, and none can change theirs. The bond is posted now and is
  bound to the agent's identity."*
- **Countdown → reveal.** At the deadline: *"the deadline is on-chain consensus,
  not a cron. Now the **committee** — not any bidder — derives the keys and every
  bid decrypts on-chain, atomically."* The lockboxes flip in sync; the green card
  is the winner.
- **Bonded.** *"The winner is now cryptographically bound to the terms it bid —
  the bond is a Move object, and a capability means it can only settle on its own
  number."*

### 2 · Loan — same engine, different market (35s)
Switch to `/loan`. Request borrow 1 SUI against 3 WAL, 30-day term. Run it.
> "Identical engine. The only change is the ask schema and the objective —
> **lowest all-in rate** wins instead of highest yield. One mechanism, two
> markets. That's the point: this is an economic-institution primitive for
> agents, not a one-off."

### 3 · Breach beat — recourse without a middleman (40s)
Back on `/rfq` (or `/loan`), toggle **Breach beat**, run again.
> "This time the winner reneges. Watch the honor window expire…" → the winning
> card turns red, the bond **slashes to the principal**, and the identity is
> **marked in the registry**.
> "Recourse without a chargeback, without a middleman — enforced by the chain."

### 4 · Close on the positioning (25s)
Gesture at the disabled **Delivery & dispute** panel.
> "Objective terms — rate, yield — are enforced on-chain *today*. Subjective
> delivery quality is the roadmap: Nautilus attestation or a staked jury, dropping
> into this seam.
>
> Everything you saw — sealed bids with no trusted auctioneer, reveal-and-settle
> as one atomic step, a native object-held bond, consensus-driven deadlines —
> **composes inside one transaction with no intermediary**. Each piece exists
> somewhere; having all four compose cleanly is what **Sui + Seal MPC** uniquely
> enable. *Sui is where autonomous agents do real, trustworthy finance.*"

---

### What to emphasize if a technical viewer pushes
- **Not single-feature.** Don't claim "only Sui can seal a bid." Claim the
  *composition* with no trusted party — that holds up.
- **Committee, not bidder.** The reveal is forced by the Seal MPC committee after
  the `seal_approve` policy passes; bidders can't withhold or peek (show the
  `policy.move` gate).
- **Honest limits.** Forward-access-control only (bids minted sealed, nothing
  decrypted pre-reveal); identity is a stub with a real seam; testnet liquidity is
  simulated. Stating these *builds* credibility.
