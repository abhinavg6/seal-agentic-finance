// Thin live-agent service. POST /agent/bid -> { valueBps, rationale, provider, model }.
// Keeps the model API key off the client. Clamps the bid and never throws to the
// caller (returns a fallback) so the headline demo run can't stall on the agent.

import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { makeProvider, type BidRequest } from './provider.js';

const app = express();
app.use(cors());
app.use(express.json());

const provider = makeProvider();
const PORT = Number(process.env.PORT ?? 8787);

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(v)));
}

app.get('/health', (_req, res) => {
  res.json({ ok: true, provider: provider.name, model: provider.model });
});

app.post('/agent/bid', async (req, res) => {
  const body = req.body as Partial<BidRequest>;
  const referenceBps = Number(body.referenceBps ?? 500);
  const scoringId = Number(body.scoringId ?? 0);
  const objective = body.objective ?? (scoringId === 1 ? 'lowest-rate' : 'highest-yield');

  // sane clamp range relative to the reference level
  const min = 1;
  const max = Math.max(Math.round(referenceBps * 3), 100);

  try {
    const out = await provider.getBid({ scoringId, objective, referenceBps });
    res.json({
      valueBps: clamp(out.valueBps, min, max),
      rationale: out.rationale,
      provider: provider.name,
      model: provider.model,
      source: 'live',
    });
  } catch (err) {
    // guarded flourish: degrade gracefully
    const fallback = objective === 'highest-yield' ? referenceBps - 5 : referenceBps + 5;
    res.json({
      valueBps: clamp(fallback, min, max),
      rationale: 'fallback (model call failed)',
      provider: provider.name,
      model: provider.model,
      source: 'fallback',
      error: String(err),
    });
  }
});

app.listen(PORT, () => {
  console.log(`live-agent backend on :${PORT} (provider=${provider.name}, model=${provider.model})`);
});
