import { readFileSync } from "node:fs";
import { createServer, request, type IncomingMessage, type ServerResponse } from "node:http";
import type { Socket } from "node:net";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { contentType } from "@/lib/paths";
import { hit } from "@/server/ratelimit";
import type { Manifest } from "@/server/projects/files";
import { annotate } from "@/server/projects/visual";
import { socketPath } from "@/server/sandbox/sandbox";

const appOrigin = new URL(env.appUrl).origin;
const inspector = readFileSync("src/gateway/inspector.js", "utf8").replace("__APP_ORIGIN__", appOrigin);
const inject = (page: string | null) => `<script data-aib-tool>${inspector.replace("__PAGE__", JSON.stringify(page).replace(/</g, "\\u003c"))}</script>`;
const bare = (h: string) => h.toLowerCase().replace(/:\d+$/, "");

type Target = { kind: "preview" | "site"; projectId: string; runtime: string; versionId?: string } | null;
async function resolve(host: string): Promise<Target> {
  const h = bare(host), pd = `.${bare(env.previewDomain)}`, sd = `.${bare(env.sitesDomain)}`;
  if (h.endsWith(pd)) {
    const p = await db.project.findUnique({ where: { previewToken: h.slice(0, -pd.length) }, include: { owner: { select: { suspendedAt: true } } } });
    return p && !p.owner.suspendedAt ? { kind: "preview", projectId: p.id, runtime: p.runtime } : null;
  }
  const p = h.endsWith(sd) ? await db.project.findUnique({ where: { siteSlug: h.slice(0, -sd.length) }, include: { owner: { select: { suspendedAt: true } } } })
    : (await db.customDomain.findFirst({ where: { hostname: h, verifiedAt: { not: null } }, include: { project: { include: { owner: { select: { suspendedAt: true } } } } } }))?.project;
  return p?.publishedId && !p.owner.suspendedAt ? { kind: "site", projectId: p.id, runtime: p.runtime, versionId: p.publishedId } : null;
}

const page = (title: string, text: string, refresh = false) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">${refresh ? '<meta http-equiv="refresh" content="4">' : ""}<title>${title}</title><body style="font:16px/1.6 system-ui;display:grid;place-content:center;min-height:90vh;text-align:center;padding:1rem;color:#26302b"><h1 style="font-size:1.4rem;margin:0">${title}</h1><p>${text}</p>`;
function send(res: ServerResponse, status: number, type: string, body: string | Buffer, head: Record<string, string> = {}) {
  res.writeHead(status, { "content-type": type, "x-content-type-options": "nosniff", ...head });
  res.end(res.req.method === "HEAD" ? undefined : body);
}
const frame = { "content-security-policy": `frame-ancestors ${appOrigin}`, "referrer-policy": "no-referrer", "x-robots-tag": "noindex", "cache-control": "no-store" };
const clientIp = (req: IncomingMessage) => (env.trustProxy && String(req.headers["x-forwarded-for"] ?? "").split(",").pop()!.trim()) || req.socket.remoteAddress || "?";

const manifests = new Map<string, Manifest>(); // Versions never change, so this cache cannot go stale.
async function fileOf(t: NonNullable<Target>, path: string) {
  const names = [path, `${path}.html`, path ? `${path}/index.html` : "index.html"].map((p) => p.replace(/^\/+/, ""));
  let found: { path: string; hash: string } | undefined;
  if (t.versionId) {
    let m = manifests.get(t.versionId);
    if (!m) {
      m = (await db.version.findUnique({ where: { id: t.versionId } }))?.manifest as Manifest | undefined;
      if (!m) return null;
      if (manifests.size > 500) manifests.clear();
      manifests.set(t.versionId, m);
    }
    const name = names.find((n) => Object.hasOwn(m!, n));
    found = name ? { path: name, hash: m[name] } : undefined;
  } else {
    const rows = await db.projectFile.findMany({ where: { projectId: t.projectId, path: { in: names } } });
    found = names.flatMap((n) => rows.find((r) => r.path === n) ?? [])[0];
  }
  return found ?? null;
}

async function readBody(req: IncomingMessage, max: number) {
  const parts: Buffer[] = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > max) throw new Error("too large"); parts.push(c); }
  return Buffer.concat(parts).toString();
}
async function form(t: NonNullable<Target>, name: string, req: IncomingMessage, res: ServerResponse) {
  const html = "text/html; charset=utf-8", back = '<a href="/">Back to the website</a>';
  if (!(await hit(`form:${t.projectId}:${clientIp(req)}`, 10, 600))) return send(res, 429, html, page("Please wait", "Too many messages were sent. Try again in a few minutes."));
  const type = req.headers["content-type"] ?? "";
  if (!type.startsWith("application/x-www-form-urlencoded") && !type.startsWith("application/json")) return send(res, 415, html, page("Not sent", `This form cannot send files. ${back}`));
  let data: Record<string, string>;
  try {
    const body = await readBody(req, 64_000);
    const raw: [string, unknown][] = type.startsWith("application/json") ? Object.entries(JSON.parse(body)) : [...new URLSearchParams(body)];
    data = Object.fromEntries(raw.slice(0, 40).map(([k, v]) => [k.slice(0, 80), String(v).slice(0, 5000)]));
  } catch { return send(res, 400, html, page("Not sent", `The form could not be read. ${back}`)); }
  await db.formSubmission.create({ data: { projectId: t.projectId, form: name.slice(0, 60) || "form", data } });
  if (type.startsWith("application/json")) return send(res, 200, "application/json", '{"ok":true}');
  send(res, 200, html, page("Thank you", `Your message was sent. ${back}`));
}

async function serveStatic(t: NonNullable<Target>, req: IncomingMessage, res: ServerResponse, url: URL) {
  const preview = t.kind === "preview", head = preview ? frame : { "referrer-policy": "strict-origin-when-cross-origin" };
  if (req.method === "POST" && url.pathname.startsWith("/__forms/")) return form(t, url.pathname.slice(9).replace(/[^\w-]/g, ""), req, res);
  if (!["GET", "HEAD"].includes(req.method!)) return send(res, 405, "text/plain", "Method not allowed");
  let path: string;
  try { path = decodeURIComponent(url.pathname).replace(/^\/+|\/+$/g, ""); } catch { return send(res, 400, "text/plain", "Bad request"); }
  const f = (await fileOf(t, path)) ?? (await fileOf(t, "404.html"));
  if (!f) return send(res, 404, "text/html; charset=utf-8", page("Page not found", preview && !path ? "This project has no index.html yet." : "There is nothing at this address.") + (preview ? inject(null) : ""), head);
  const status = f.path === "404.html" && path !== "404.html" ? 404 : 200;
  if (!preview && req.headers["if-none-match"] === `"${f.hash}"`) { res.writeHead(304); return res.end(); }
  const data = Buffer.from((await db.blob.findUniqueOrThrow({ where: { hash: f.hash } })).data), type = contentType(f.path);
  if (preview && type.startsWith("text/html")) return send(res, status, type, addScript(annotate(data.toString()), f.path), head);
  send(res, status, type, data, preview ? head : { ...head, etag: `"${f.hash}"`, "cache-control": "public, max-age=60" });
}
const addScript = (html: string, p: string | null) => { const i = html.search(/<head[^>]*>/i); const at = i < 0 ? -1 : html.indexOf(">", i) + 1; return at > 0 ? html.slice(0, at) + inject(p) + html.slice(at) : html + inject(p); };

const HOP = ["connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "te", "trailer", "transfer-encoding", "upgrade"];
const touched = new Map<string, number>();
function touch(id: string) {
  if (Date.now() - (touched.get(id) ?? 0) < 30_000) return;
  touched.set(id, Date.now());
  db.sandbox.updateMany({ where: { projectId: id }, data: { lastUsedAt: new Date() } }).catch(() => {});
}
/** Previews are shown in an iframe on another site, where only partitioned cookies work. */
const cookies = (list: string[]) => list.map((c) => c.split(";").filter((p) => !/^\s*(samesite|secure|partitioned|domain)\b/i.test(p)).join(";") + "; SameSite=None; Secure; Partitioned");

function proxy(t: NonNullable<Target>, req: IncomingMessage, res: ServerResponse) {
  touch(t.projectId);
  const headers = { ...req.headers, "x-forwarded-proto": env.scheme, "x-forwarded-for": clientIp(req), "accept-encoding": "identity" };
  for (const h of HOP) delete (headers as Record<string, unknown>)[h];
  const up = request({ socketPath: socketPath(t.projectId), path: req.url, method: req.method, headers, timeout: 60_000 }, (r) => {
    const h: Record<string, string | string[] | undefined> = { ...r.headers, ...frame };
    for (const k of [...HOP, "x-frame-options"]) delete h[k];
    if (r.headers["set-cookie"]) h["set-cookie"] = cookies(r.headers["set-cookie"]);
    if (!String(r.headers["content-type"] ?? "").startsWith("text/html") || r.headers["content-encoding"] || req.method === "HEAD") { res.writeHead(r.statusCode!, h); r.pipe(res); return; }
    const parts: Buffer[] = []; let n = 0;
    r.on("data", (c) => { n += c.length; if (n < 8_000_000) parts.push(c); else r.destroy(); });
    r.on("end", () => { delete h["content-length"]; delete h.etag; res.writeHead(r.statusCode!, h); res.end(addScript(Buffer.concat(parts).toString(), null)); });
    r.on("error", () => res.destroy());
  });
  up.on("timeout", () => up.destroy());
  up.on("error", async () => {
    if (res.headersSent) return void res.destroy();
    const s = await db.sandbox.findUnique({ where: { projectId: t.projectId } }).catch(() => null);
    const starting = s?.status === "STARTING";
    send(res, 503, "text/html; charset=utf-8", page(starting ? "Starting your application" : "The preview is not running", starting ? "This page refreshes by itself." : "Press Run in the workspace to build and start it.", starting) + inject(null), frame);
  });
  req.pipe(up);
}

const server = createServer(async (req, res) => {
  try {
    const host = req.headers.host ?? "", url = new URL(req.url ?? "/", "http://x");
    // Caddy asks this before it issues a certificate for a hostname.
    if (url.pathname === "/__gateway/tls-check") {
      const d = bare(url.searchParams.get("domain") ?? "");
      return send(res, (await resolve(d)) ? 200 : 404, "text/plain", "");
    }
    if (url.pathname === "/__gateway/health") return send(res, 200, "text/plain", "ok");
    const t = await resolve(host);
    if (!t) return send(res, 404, "text/html; charset=utf-8", page("Nothing here", "This address is not connected to a published website."));
    if (t.kind === "preview" && t.runtime !== "STATIC") return proxy(t, req, res);
    await serveStatic(t, req, res, url);
  } catch (e) {
    console.error("[gateway]", e);
    if (!res.headersSent) send(res, 500, "text/plain", "Something went wrong"); else res.destroy();
  }
});
server.on("upgrade", async (req, socket: Socket, head) => {
  socket.on("error", () => socket.destroy());
  const t = await resolve(req.headers.host ?? "").catch(() => null);
  if (t?.kind !== "preview" || t.runtime === "STATIC") return socket.destroy();
  const up = request({ socketPath: socketPath(t.projectId), path: req.url, method: req.method, headers: req.headers });
  up.on("error", () => socket.destroy());
  up.on("response", () => socket.destroy());
  up.on("upgrade", (r, us, h) => {
    socket.write(`HTTP/1.1 101 Switching Protocols\r\n${Object.entries(r.headers).map(([k, v]) => `${k}: ${v}`).join("\r\n")}\r\n\r\n`);
    if (h.length) socket.write(h);
    if (head.length) us.write(head);
    us.on("error", () => socket.destroy()); us.pipe(socket); socket.pipe(us); socket.on("close", () => us.destroy());
  });
  up.end();
});
server.requestTimeout = 120_000;
server.listen(env.gatewayPort, () => console.log(`Gateway on port ${env.gatewayPort}`));
