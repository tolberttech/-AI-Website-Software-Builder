import Anthropic from "@anthropic-ai/sdk";
import { ProviderError, type Msg, type Provider, type Reply, type Request } from "./types";

type B = Anthropic.Beta.Messages.BetaMessageParam;

function toMessages(msgs: Msg[]): B[] {
  return msgs.map((m): B => {
    if (m.role === "user") return { role: "user", content: m.text };
    if (m.role === "tool") return { role: "user", content: m.results.map((r) => ({ type: "tool_result" as const, tool_use_id: r.id, content: r.content || "(empty)", is_error: r.isError })) };
    if (m.native?.provider === "anthropic") return { role: "assistant", content: m.native.message as Anthropic.Beta.Messages.BetaContentBlockParam[] };
    return { role: "assistant", content: [...(m.text ? [{ type: "text" as const, text: m.text }] : []), ...m.calls.map((c) => ({ type: "tool_use" as const, id: c.id, name: c.name, input: c.input as object }))] };
  });
}

export function anthropicProvider(apiKey: string, baseURL?: string): Provider {
  const client = new Anthropic({ apiKey, baseURL: baseURL || "https://api.anthropic.com", maxRetries: 3 });
  return {
    async complete(req: Request): Promise<Reply> {
      const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
      const messages = toMessages(req.messages);
      // Policy refusals on Opus and Sonnet can be served by another Claude model within the same call.
      const fallback = /opus|sonnet|fable/.test(req.model);
      for (let attempt = 0; ; attempt++) {
        try {
          const stream = client.beta.messages.stream({
            model: req.model, max_tokens: 64_000, system: req.system, messages,
            thinking: { type: "adaptive" }, output_config: { effort: req.effort }, cache_control: { type: "ephemeral" },
            ...(req.tools.length ? { tools: req.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.schema as Anthropic.Beta.Messages.BetaTool.InputSchema, eager_input_streaming: true })) } : {}),
            ...(fallback ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
          }, { signal: req.signal });
          if (req.onText) stream.on("text", req.onText);
          const m = await stream.finalMessage();
          usage.input += m.usage.input_tokens; usage.output += m.usage.output_tokens;
          usage.cacheRead += m.usage.cache_read_input_tokens ?? 0; usage.cacheWrite += m.usage.cache_creation_input_tokens ?? 0;
          const calls = m.stop_reason === "tool_use" ? m.content.flatMap((b) => (b.type === "tool_use" ? [{ id: b.id, name: b.name, input: b.input }] : [])) : [];
          const text = m.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
          const stop = m.stop_reason === "tool_use" ? "tools" : m.stop_reason === "refusal" ? "refusal" : m.stop_reason === "end_turn" || m.stop_reason === "stop_sequence" ? "end" : "length";
          return { text, calls, stop, usage, native: m.content };
        } catch (e) {
          if (e instanceof Anthropic.APIUserAbortError || req.signal?.aborted) throw e;
          if (e instanceof Anthropic.RateLimitError) throw new ProviderError("Anthropic rate limit reached", true, 429);
          if (e instanceof Anthropic.APIConnectionError) throw new ProviderError("Could not reach Anthropic", true);
          if (e instanceof Anthropic.APIError) throw new ProviderError(`Anthropic: ${e.message}`, !e.status || e.status >= 500 || [401, 403, 404].includes(e.status), e.status);
          // Unparseable streamed tool input, or a stream that dropped: send the same turn again.
          if (attempt >= 2) throw new ProviderError(`Anthropic stream failed: ${(e as Error).message}`, true);
        }
      }
    },
  };
}
