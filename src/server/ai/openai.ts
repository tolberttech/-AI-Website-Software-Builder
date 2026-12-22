import OpenAI from "openai";
import { ProviderError, type Msg, type Provider, type Reply, type Request, type ToolCall } from "./types";

type P = OpenAI.Chat.Completions.ChatCompletionMessageParam;
/** Gemini returns reasoning signatures in `extra_content`; they must be sent back with the call. */
type Call = OpenAI.Chat.Completions.ChatCompletionMessageFunctionToolCall & { extra_content?: unknown };

function toMessages(provider: string, system: string, msgs: Msg[]): P[] {
  return [{ role: "system", content: system }, ...msgs.flatMap((m): P[] => {
    if (m.role === "user") return [{ role: "user", content: m.text }];
    if (m.role === "tool") return m.results.map((r) => ({ role: "tool", tool_call_id: r.id, content: r.isError ? `ERROR: ${r.content}` : r.content || "(empty)" }));
    if (m.native?.provider === provider) return [m.native.message as P];
    return [{ role: "assistant", content: m.text || null, ...(m.calls.length ? { tool_calls: m.calls.map((c) => ({ id: c.id, type: "function" as const, function: { name: c.name, arguments: JSON.stringify(c.input) } })) } : {}) }];
  })];
}

/** OpenAI, Gemini (through its OpenAI-compatible endpoint) and other services that speak Chat Completions. */
export function openaiProvider(name: string, apiKey: string, baseURL?: string): Provider {
  const client = new OpenAI({ apiKey, baseURL: baseURL || "https://api.openai.com/v1", maxRetries: 3 });
  return {
    async complete(req: Request): Promise<Reply> {
      try {
        const stream = await client.chat.completions.create({
          model: req.model, stream: true, stream_options: { include_usage: true }, messages: toMessages(name, req.system, req.messages),
          ...(name === "compatible" ? {} : { reasoning_effort: req.effort }),
          ...(req.tools.length ? { tools: req.tools.map((t) => ({ type: "function" as const, function: { name: t.name, description: t.description, parameters: t.schema } })) } : {}),
        }, { signal: req.signal });
        let text = "", finish: string | null = null;
        const calls: Call[] = [], usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
        for await (const chunk of stream) {
          if (chunk.usage) {
            usage.cacheRead = chunk.usage.prompt_tokens_details?.cached_tokens ?? 0;
            usage.input = chunk.usage.prompt_tokens - usage.cacheRead; usage.output = chunk.usage.completion_tokens;
          }
          const c = chunk.choices[0];
          if (!c) continue;
          if (c.delta.content) { text += c.delta.content; req.onText?.(c.delta.content); }
          for (const d of (c.delta.tool_calls ?? []) as (NonNullable<typeof c.delta.tool_calls>[number] & { extra_content?: unknown })[]) {
            const t = (calls[d.index ?? calls.length] ??= { id: "", type: "function", function: { name: "", arguments: "" } });
            if (d.id) t.id = d.id;
            if (d.function?.name) t.function.name += d.function.name;
            if (d.function?.arguments) t.function.arguments += d.function.arguments;
            if (d.extra_content) t.extra_content = d.extra_content;
          }
          finish = c.finish_reason ?? finish;
        }
        if (!finish) throw new ProviderError(`${name}: the response was cut off`, true);
        const list = calls.filter(Boolean);
        const parsed: ToolCall[] = list.map((c) => {
          try { return { id: c.id, name: c.function.name, input: JSON.parse(c.function.arguments || "{}") }; }
          catch { return { id: c.id, name: c.function.name, input: {}, invalid: true }; }
        });
        // Some compatible services finish with "stop" even when they return tool calls.
        const useTools = list.length > 0 && (finish === "tool_calls" || finish === "stop");
        return {
          text, usage, calls: useTools ? parsed : [], stop: useTools ? "tools" : finish === "stop" ? "end" : finish === "content_filter" ? "refusal" : "length",
          native: { role: "assistant", content: text || null, ...(useTools ? { tool_calls: list } : {}) },
        };
      } catch (e) {
        if (e instanceof OpenAI.APIUserAbortError || e instanceof ProviderError) throw e;
        if (e instanceof OpenAI.APIConnectionError) throw new ProviderError(`Could not reach ${name}`, true);
        if (e instanceof OpenAI.APIError) throw new ProviderError(`${name}: ${e.message}`, !e.status || e.status >= 500 || [401, 403, 404, 429].includes(e.status), e.status);
        throw e;
      }
    },
  };
}
