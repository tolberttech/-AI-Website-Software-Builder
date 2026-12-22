import { db } from "../src/lib/db";
import { env } from "../src/lib/env";
import { PLANS } from "../src/server/billing/plans";

/** Adds missing plans, prices and models. Never overwrites changes made in the admin area. */
for (const [sort, p] of PLANS.entries()) {
  if (await db.plan.findUnique({ where: { id: p.id } })) continue;
  await db.plan.create({ data: { id: p.id, name: p.name, blurb: p.blurb, sort, limits: p.limits, highlights: p.highlights, prices: p.usd ? { create: [{ currency: "USD", interval: "MONTH", amount: p.usd[0] }, { currency: "USD", interval: "YEAR", amount: p.usd[1] }] } : undefined } });
}

// US dollars per million tokens. Check each provider's price page and update these in Admin > AI models.
type M = [provider: string, modelId: string, label: string, tier: "FAST" | "BALANCED" | "POWERFUL", priority: number, input: number, output: number, cacheRead: number, cacheWrite: number];
const models: M[] = [
  ["anthropic", "claude-haiku-5-5", "Claude Haiku 5.5", "FAST", 10, 0.1, 0.5, 0.01, 0.125],
  ["anthropic", "claude-sonnet-5-6", "Claude Sonnet 5.6", "BALANCED", 10, 2, 10, 0.1, 2.5],
  ["anthropic", "claude-opus-5-6", "Claude Opus 5.6", "POWERFUL", 10, 4, 20, 0.2, 5],
  ["openai", "gpt-5.4-mini", "GPT-5.4 mini", "FAST", 20, 0.75, 4.5, 0.075, 0.75],
  ["openai", "gpt-5.4", "GPT-5.4", "BALANCED", 20, 2.5, 15, 0.25, 2.5],
  ["openai", "gpt-5.5", "GPT-5.5", "POWERFUL", 20, 5, 30, 0.5, 5],
  ["gemini", "gemini-3.8-flash", "Gemini 3.8 Flash", "FAST", 30, 1.5, 7.5, 0.15, 1.5],
];
if (!(await db.aiModel.count())) for (const [provider, modelId, label, tier, priority, inputPrice, outputPrice, cacheRead, cacheWrite] of models)
  await db.aiModel.create({ data: { provider, modelId, label, tier, priority, inputPrice, outputPrice, cacheRead, cacheWrite } });

if (env.adminEmail) await db.user.updateMany({ where: { email: env.adminEmail, emailVerified: { not: null } }, data: { role: "SUPER_ADMIN" } });
console.log("Seeded plans, prices and AI models");
await db.$disconnect();
