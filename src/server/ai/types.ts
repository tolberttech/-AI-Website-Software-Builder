export type ToolDef = { name: string; description: string; schema: Record<string, unknown> };
export type ToolCall = { id: string; name: string; input: unknown; invalid?: boolean };
export type ToolResult = { id: string; content: string; isError?: boolean };

export type Msg =
  | { role: "user"; text: string }
  /** `native` is the provider's own message. It is replayed unchanged to the same provider (reasoning blocks depend on it). */
  | { role: "assistant"; text: string; calls: ToolCall[]; native?: { provider: string; message: unknown } }
  | { role: "tool"; results: ToolResult[] };

export type Usage = { input: number; output: number; cacheRead: number; cacheWrite: number };
export type Reply = { text: string; calls: ToolCall[]; stop: "end" | "tools" | "length" | "refusal"; usage: Usage; native: unknown };
export type Request = {
  model: string; system: string; messages: Msg[]; tools: ToolDef[]; effort: "low" | "medium" | "high";
  onText?: (delta: string) => void; signal?: AbortSignal;
};
export interface Provider { complete(req: Request): Promise<Reply>; }

export class ProviderError extends Error {
  /** `retryable`: another model may succeed. */
  constructor(message: string, public retryable: boolean, public status?: number) { super(message); }
}
