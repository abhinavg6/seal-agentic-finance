// Provider abstraction for the live bidder agent. Choose via LIVE_AGENT_PROVIDER
// (anthropic | openai). The model returns a single numeric bid (bps) plus a short
// rationale; only the number is sealed and submitted by the frontend.

import Anthropic from '@anthropic-ai/sdk';
import OpenAI from 'openai';

export interface BidRequest {
  /** 0 = highest-yield (RFQ), 1 = lowest-rate (loan). */
  scoringId: number;
  objective: 'highest-yield' | 'lowest-rate';
  referenceBps: number;
}

export interface BidResponse {
  valueBps: number;
  rationale: string;
}

export interface BidProvider {
  name: string;
  model: string;
  getBid(req: BidRequest): Promise<BidResponse>;
}

function prompt(req: BidRequest): string {
  const role =
    req.objective === 'highest-yield'
      ? 'a liquidity provider competing to offer the HIGHEST guaranteed yield (in basis points) on a short-dated placement'
      : 'a lender competing to offer the LOWEST all-in interest rate (in basis points) on a collateralized loan';
  return [
    `You are ${role}.`,
    `The market reference level is ~${req.referenceBps} bps.`,
    `You win only if your number is the best among competitors, but a bid that is too aggressive loses money.`,
    `Respond with STRICT JSON only: {"valueBps": <integer>, "rationale": "<one short sentence>"}.`,
  ].join(' ');
}

/** Pull the first JSON object (or first integer) out of model text. */
export function parseBid(text: string, fallbackBps: number): BidResponse {
  const jsonMatch = text.match(/\{[\s\S]*?\}/);
  if (jsonMatch) {
    try {
      const j = JSON.parse(jsonMatch[0]);
      if (typeof j.valueBps === 'number') {
        return { valueBps: Math.round(j.valueBps), rationale: String(j.rationale ?? '') };
      }
    } catch {
      /* fall through */
    }
  }
  const num = text.match(/-?\d+(\.\d+)?/);
  return {
    valueBps: num ? Math.round(parseFloat(num[0])) : fallbackBps,
    rationale: text.slice(0, 140).trim(),
  };
}

function anthropicProvider(): BidProvider {
  const model = process.env.ANTHROPIC_MODEL ?? 'claude-sonnet-4-6';
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  return {
    name: 'anthropic',
    model,
    async getBid(req) {
      const msg = await client.messages.create({
        model,
        max_tokens: 200,
        messages: [{ role: 'user', content: prompt(req) }],
      });
      const text = msg.content
        .map((b) => (b.type === 'text' ? b.text : ''))
        .join('');
      return parseBid(text, req.referenceBps);
    },
  };
}

function openAIProvider(): BidProvider {
  const model = process.env.OPENAI_MODEL ?? 'gpt-4o-mini';
  const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  return {
    name: 'openai',
    model,
    async getBid(req) {
      const r = await client.chat.completions.create({
        model,
        max_tokens: 200,
        messages: [{ role: 'user', content: prompt(req) }],
      });
      return parseBid(r.choices[0]?.message?.content ?? '', req.referenceBps);
    },
  };
}

export function makeProvider(): BidProvider {
  const which = (process.env.LIVE_AGENT_PROVIDER ?? 'anthropic').toLowerCase();
  return which === 'openai' ? openAIProvider() : anthropicProvider();
}
