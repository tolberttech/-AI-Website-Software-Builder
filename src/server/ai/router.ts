import { db, type AiModel } from "@/lib/db";
import { creditsLeft, DEFAULT_CREDITS_PER_USD, setting } from "../billing/plans";
import { ApiError } from "../errors";
import { reportError } from "../log";
import { anthropicProvider } from "./anthropic";
import { openaiProvider } from "./openai";
import { ProviderError, type Msg, type Provider, type Reply, type ToolDef, type Usage } from "./types";

export type Tier = "FAST" | "BALANCED" | "POWERFUL";
const cache = new Map<string, Provider>();

export function provider(name: string): Provider | null {
  if (cache.has(name)) return cache.get(name)!;
  const e = process.env;
  const make = (): Provider | null => {
    switch (name) {
      // Not ANTHROPIC_BASE_URL: developer tools set that for themselves.
      case "anthropic": return e.ANTHROPIC_API_KEY ? anthropicProvider(e.ANTHROPIC_API_KEY, e.AIB_ANTHROPIC_BASE_URL) : null;
      case "openai": return e.OPENAI_API_KEY ? openaiProvider("openai", e.OPENAI_API_KEY, e.OPENAI_BASE_URL) : null;
      case "gemini": return e.GEMINI_API_KEY ? openaiProvider("gemini", e.GEMINI_API_KEY, "https://generativelanguage.googleapis.com/v1beta/openai/") : null;
      case "compatible": return e.COMPATIBLE_API_KEY && e.COMPATIBLE_BASE_URL ? openaiProvider("compatible", e.COMPATIBLE_API_KEY, e.COMPATIBLE_BASE_URL) : null;
      default: return null;
    }
  };
  const p = make();
  if (p) cache.set(name, p);
  return p;
}
export const PROVIDERS = ["anthropic", "openai", "gemini", "compatible"] as const;
export const configuredProviders = () => PROVIDERS.filter((p) => provider(p));

export const cost = (m: Pick<AiModel, "inputPrice" | "outputPrice" | "cacheRead" | "cacheWrite">, u: Usage) =>
  (u.input * m.inputPrice + u.output * m.outputPrice + u.cacheRead * m.cacheRead + u.cacheWrite * m.cacheWrite) / 1e6;

const ORDER: Record<Tier, Tier[]> = { FAST: ["FAST", "BALANCED", "POWERFUL"], BALANCED: ["BALANCED", "POWERFUL", "FAST"], POWERFUL: ["POWERFUL", "BALANCED", "FAST"] };
export async function candidates(tier: Tier): Promise<AiModel[]> {
  const all = await db.aiModel.findMany({ where: { enabled: true }, orderBy: [{ priority: "asc" }, { modelId: "asc" }] });
  return ORDER[tier].flatMap((t) => all.filter((m) => m.tier === t && provider(m.provider)));
}

export type Session = { models: AiModel[]; at: number };
export async function openSession(tier: Tier): Promise<Session> {
  const models = await candidates(tier);
  if (!models.length) throw new ApiError(503, "No AI provider is configured. An administrator needs to add an API key.", "no_ai");
  return { models, at: 0 };
}

/**
 * One model call: checks credits, falls back to the next model on provider failure, records usage.
 * A session stays on the model it fell back to, so a conversation never bounces between providers.
 */
export async function complete(s: Session, req: {
  userId: string; projectId?: string; runId?: string; agent: string; system: string; messages: Msg[]; tools: ToolDef[];
  effort?: "low" | "medium" | "high"; onText?: (d: string) => void; signal?: AbortSignal;
}): Promise<Reply & { provider: string; credits: number }> {
  if ((await creditsLeft(req.userId)) <= 0) throw new ApiError(402, "You have used all your AI credits for this month. Upgrade your plan to continue.", "credits");
  for (;;) {
    const m = s.models[s.at], t0 = Date.now();
    try {
      const r = await provider(m.provider)!.complete({ model: m.modelId, system: req.system, messages: req.messages, tools: req.tools, effort: req.effort ?? "medium", onText: req.onText, signal: req.signal });
      const costUsd = cost(m, r.usage), credits = costUsd * (await setting("creditsPerUsd", DEFAULT_CREDITS_PER_USD));
      await db.usageEvent.create({ data: { userId: req.userId, projectId: req.projectId, runId: req.runId, agent: req.agent, provider: m.provider, modelId: m.modelId, inputTokens: r.usage.input, outputTokens: r.usage.output, cacheReadTokens: r.usage.cacheRead, cacheWriteTokens: r.usage.cacheWrite, costUsd, credits, latencyMs: Date.now() - t0 } });
      return { ...r, provider: m.provider, credits };
    } catch (e) {
      if (!(e instanceof ProviderError)) throw e;
      await reportError(`ai:${m.provider}:${m.modelId}`, e, req.projectId);
      if (!e.retryable || s.at + 1 >= s.models.length) throw new ApiError(502, e.retryable ? "The AI service is not available right now. Please try again shortly." : "The AI service could not process this request.", "ai_failed");
      s.at++;
    }
  }
}
