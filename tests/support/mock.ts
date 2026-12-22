import { createHash, createHmac } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { script, type Step } from "./ai-script";

export const KEYS = { paystack: "sk_test_paystack", flutterwave: "FLWSECK_TEST", flwHash: "flw-hash", stripe: "sk_test_stripe", stripeHook: "whsec_test" };
/* eslint-disable @typescript-eslint/no-explicit-any -- stands in for other companies' APIs */
type Any = any;

/** Stand-ins for paid outside services. They check what the platform sends and answer in the documented format. */
export async function startMock(port: number) {
  const s = { ai: [] as Any[], payments: new Map<string, Any>(), netlify: new Map<string, Any>(), vercel: new Map<string, Any>(), repos: new Map<string, Any>(), log: [] as string[] };
  const body = async (r: IncomingMessage) => { const p: Buffer[] = []; for await (const c of r) p.push(c); return Buffer.concat(p); };
  const json = (r: ServerResponse, d: unknown, status = 200) => { r.writeHead(status, { "content-type": "application/json", "request-id": "req_mock" }); r.end(JSON.stringify(d)); };
  const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

  async function anthropic(b: Any, req: IncomingMessage, res: ServerResponse) {
    s.ai.push({ provider: "anthropic", ...b, beta: req.headers["anthropic-beta"] });
    const text = (c: Any): string => (typeof c === "string" ? c : c.map((x: Any) => x.text ?? (typeof x.content === "string" ? x.content : "")).join(""));
    const first = text(b.messages[0].content);
    if (/provider outage/i.test(first)) return json(res, { type: "error", error: { type: "permission_error", message: "Key disabled" } }, 403);
    // The API rejects a tool_use without a matching result; so does this.
    for (const [i, m] of b.messages.entries()) if (m.role === "assistant") for (const c of m.content) if (c.type === "tool_use" && !b.messages[i + 1]?.content?.some?.((r: Any) => r.type === "tool_result" && r.tool_use_id === c.id)) return json(res, { type: "error", error: { type: "invalid_request_error", message: `tool_use ${c.id} has no tool_result` } }, 400);
    const step: Step = script({ system: typeof b.system === "string" ? b.system : text(b.system), first, tools: (b.tools ?? []).map((t: Any) => t.name), turn: b.messages.filter((m: Any) => m.role === "assistant").length, lastTool: text(b.messages.at(-1).content) });
    res.writeHead(200, { "content-type": "text/event-stream" });
    const ev = (type: string, d: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...d })}\n\n`);
    ev("message_start", { message: { id: `msg_${s.ai.length}`, type: "message", role: "assistant", model: b.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1000, output_tokens: 1, cache_read_input_tokens: 500, cache_creation_input_tokens: 0 } } });
    ev("content_block_start", { index: 0, content_block: { type: "thinking", thinking: "", signature: "" } });
    ev("content_block_delta", { index: 0, delta: { type: "signature_delta", signature: "sig" } });
    ev("content_block_stop", { index: 0 });
    let i = 1;
    if (step.text) { ev("content_block_start", { index: i, content_block: { type: "text", text: "" } }); ev("content_block_delta", { index: i, delta: { type: "text_delta", text: step.text } }); if (step.delayMs) await Promise.race([sleep(step.delayMs), new Promise((ok) => res.on("close", ok))]); ev("content_block_stop", { index: i++ }); }
    if (step.tool) { ev("content_block_start", { index: i, content_block: { type: "tool_use", id: `toolu_${s.ai.length}`, name: step.tool.name, input: {} } }); const j = JSON.stringify(step.tool.input); for (let k = 0; k < j.length; k += 400) ev("content_block_delta", { index: i, delta: { type: "input_json_delta", partial_json: j.slice(k, k + 400) } }); ev("content_block_stop", { index: i }); }
    ev("message_delta", { delta: { stop_reason: step.tool ? "tool_use" : "end_turn", stop_sequence: null }, usage: { output_tokens: 200 } });
    ev("message_stop", {}); res.end();
  }
  function openai(b: Any, res: ServerResponse) {
    s.ai.push({ provider: "openai", ...b });
    const step = script({ system: b.messages[0].content, first: b.messages[1].content, tools: (b.tools ?? []).map((t: Any) => t.function.name), turn: b.messages.filter((m: Any) => m.role === "assistant").length, lastTool: String(b.messages.at(-1).content) });
    res.writeHead(200, { "content-type": "text/event-stream" });
    const ev = (d: object) => res.write(`data: ${JSON.stringify({ id: "c1", object: "chat.completion.chunk", created: 1, model: b.model, ...d })}\n\n`);
    if (step.text) ev({ choices: [{ index: 0, delta: { role: "assistant", content: step.text }, finish_reason: null }] });
    if (step.tool) { const j = JSON.stringify(step.tool.input); ev({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: `call_${s.ai.length}`, type: "function", function: { name: step.tool.name, arguments: "" } }] }, finish_reason: null }] }); for (let k = 0; k < j.length; k += 300) ev({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: j.slice(k, k + 300) } }] }, finish_reason: null }] }); }
    ev({ choices: [{ index: 0, delta: {}, finish_reason: step.tool ? "tool_calls" : "stop" }] });
    ev({ choices: [], usage: { prompt_tokens: 1000, completion_tokens: 100, total_tokens: 1100, prompt_tokens_details: { cached_tokens: 200 } } });
    res.end("data: [DONE]\n\n");
  }

  const server = createServer(async (req, res) => {
    try {
      const u = new URL(req.url!, "http://mock"), raw = await body(req), p = u.pathname, m = req.method!, b = (): Any => JSON.parse(raw.toString()), auth = req.headers.authorization;
      s.log.push(`${m} ${p}`);
      if (p === "/anthropic/v1/messages") return (auth === "Bearer mock-key" || req.headers["x-api-key"] === "mock-key") ? await anthropic(b(), req, res) : json(res, { type: "error", error: { type: "authentication_error", message: "bad key" } }, 401);
      if (p === "/openai/chat/completions") return openai(b(), res);
      // Test controls
      if (p === "/_ai") return json(res, s.ai.slice(Number(u.searchParams.get("from") ?? 0)));
      if (p === "/_pay") { const t = s.payments.get(b().reference); Object.assign(t, b()); return json(res, t); }
      if (p === "/_payments") return json(res, Object.fromEntries(s.payments));
      if (p === "/_state") return json(res, { netlify: [...s.netlify.values()].map((d) => ({ ...d, uploaded: Object.fromEntries(d.uploaded ?? []) })), vercel: [...s.vercel.values()], repos: Object.fromEntries(s.repos) });

      if (p === "/paystack/transaction/initialize") { if (auth !== `Bearer ${KEYS.paystack}`) return json(res, { message: "Invalid key" }, 401); const d = b(); s.payments.set(d.reference, { ...d, status: "abandoned" }); return json(res, { status: true, data: { authorization_url: `https://checkout.paystack.com/${d.reference}`, reference: d.reference } }); }
      if (p.startsWith("/paystack/transaction/verify/")) { const d = s.payments.get(decodeURIComponent(p.split("/").pop()!)); return d ? json(res, { status: true, data: { status: d.status, reference: d.reference, amount: d.paid ?? d.amount, currency: d.currency } }) : json(res, { message: "Not found" }, 404); }
      if (p === "/flw/payments") { const d = b(); s.payments.set(d.tx_ref, { ...d, status: "pending" }); return json(res, { status: "success", data: { link: `https://checkout.flutterwave.com/${d.tx_ref}` } }); }
      if (p === "/flw/transactions/verify_by_reference") { const d = s.payments.get(u.searchParams.get("tx_ref")!); return d ? json(res, { status: "success", data: { status: d.status, tx_ref: d.tx_ref, amount: d.paid ?? d.amount, currency: d.currency } }) : json(res, { message: "Not found" }, 404); }

      if (p.startsWith("/netlify/") || p.startsWith("/vercel/") || p.startsWith("/github/")) if (auth !== "Bearer good-token") return json(res, { message: "Bad credentials" }, 401);
      if (p === "/netlify/user") return json(res, { email: "owner@example.com" });
      if (p === "/netlify/sites" && m === "POST") return json(res, { id: "site1" }, 201);
      if (p === "/netlify/sites/site1" && m === "GET") return json(res, { id: "site1" });
      if (p === "/netlify/sites/site1/deploys") { const id = `d${s.netlify.size + 1}`; s.netlify.set(id, { id, files: b().files, uploaded: new Map(), polls: 0 }); return json(res, { id, required: [...new Set(Object.values(b().files))] }); }
      let x = /^\/netlify\/deploys\/(\w+)\/files\/(.+)$/.exec(p);
      if (x) { const d = s.netlify.get(x[1])!, path = `/${decodeURIComponent(x[2])}`; if (createHash("sha1").update(raw).digest("hex") !== d.files[path]) return json(res, { message: "hash mismatch" }, 422); d.uploaded.set(path, raw.length); return json(res, {}); }
      x = /^\/netlify\/deploys\/(\w+)$/.exec(p);
      if (x) { const d = s.netlify.get(x[1])!; return json(res, ++d.polls < 2 ? { state: "processing" } : { state: "ready", ssl_url: "https://site1.netlify.app" }); }

      if (p === "/vercel/v2/user") return json(res, { user: { username: "owner" } });
      if (p === "/vercel/v11/projects") return json(res, { error: { message: "exists" } }, 409);
      if (/^\/vercel\/v10\/projects\/[^/]+\/env$/.test(p)) { s.vercel.set("env", { env: b() }); return json(res, {}); }
      if (p === "/vercel/v13/deployments" && m === "POST") { const id = `dpl_${s.vercel.size}`, d = b(); s.vercel.set(id, { id, ...d, files: d.files.map((f: Any) => f.file), fail: d.files.some((f: Any) => f.file === "fail-on-host.txt") }); return json(res, { id }); }
      x = /^\/vercel\/v13\/deployments\/(\w+)$/.exec(p);
      if (x) { const d = s.vercel.get(x[1])!; return json(res, d.fail ? { readyState: "ERROR", errorMessage: "Build failed on the host" } : { readyState: "READY", url: "x.vercel.app", alias: ["my-app.vercel.app"] }); }

      if (p === "/github/user") return json(res, { login: "owner" });
      if (p === "/github/user/repos") { const d = b(), n = `owner/${d.name}`; s.repos.set(n, { private: d.private, commits: ["initial"], blobs: 0, tree: [] }); return json(res, { full_name: n }, 201); }
      x = /^\/github\/repos\/(owner\/[^/]+)(.*)$/.exec(p);
      const r = x && s.repos.get(x[1]);
      if (x && r) {
        const rest = x[2];
        if (!rest) return json(res, { default_branch: "main", full_name: x[1] });
        if (rest === "/git/ref/heads/main") return json(res, { object: { sha: r.commits.at(-1) } });
        if (rest === "/git/blobs") { r.blobs++; return json(res, { sha: createHash("sha1").update(b().content).digest("hex") }, 201); }
        if (rest === "/git/trees") { r.tree = b().tree.map((t: Any) => t.path); return json(res, { sha: "tree1" }, 201); }
        if (rest === "/git/commits") { const d = b(); if (d.parents[0] !== r.commits.at(-1)) return json(res, { message: "not a fast forward" }, 422); r.pending = `c${r.commits.length}`; return json(res, { sha: r.pending }, 201); }
        if (rest === "/git/refs/heads/main" && m === "PATCH") { if (b().force) return json(res, { message: "force push" }, 422); r.commits.push(b().sha); return json(res, {}); }
      }
      json(res, { message: `mock has no ${m} ${p}` }, 404);
    } catch (e) { console.error("[mock]", e); if (!res.headersSent) json(res, { message: String(e) }, 500); else res.end(); }
  });
  await new Promise<void>((ok) => server.listen(port, "127.0.0.1", ok));
  return () => new Promise((ok) => { server.closeAllConnections(); server.close(ok); });
}
export const sign = (key: string, body: string) => createHmac("sha512", key).update(body).digest("hex");
