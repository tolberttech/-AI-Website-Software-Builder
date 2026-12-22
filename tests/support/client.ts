import { randomBytes } from "node:crypto";
import { request } from "node:http";
import pg from "pg";
import { DB, GATEWAY, MOCK, WEB } from "./ports";

/* eslint-disable @typescript-eslint/no-explicit-any -- tests read API responses freely */
export const pool = new pg.Pool({ connectionString: DB, max: 4 });
export const sql = async (q: string, v: unknown[] = []) => (await pool.query(q, v)).rows as any[];
export const APP = `http://localhost:${WEB}`;
export const mock = async (path: string, data?: unknown) => (await fetch(`http://127.0.0.1:${MOCK}${path}`, data ? { method: "POST", body: JSON.stringify(data) } : undefined)).json() as Promise<any>;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export type Res = { status: number; data: any; headers: Headers };
export class User {
  cookie = "";
  constructor(public email: string, public id = "") {}
  async call(method: string, path: string, data?: unknown, origin = APP): Promise<Res> {
    const raw = data instanceof Uint8Array;
    const r = await fetch(`http://127.0.0.1:${WEB}/api${path}`, { method, redirect: "manual", headers: { origin, cookie: this.cookie, ...(data && !raw ? { "content-type": "application/json" } : {}) }, body: raw ? new Uint8Array(data) : data === undefined ? undefined : JSON.stringify(data) });
    const set = r.headers.getSetCookie()[0];
    if (set) this.cookie = set.split(";")[0];
    const type = r.headers.get("content-type") ?? "";
    return { status: r.status, data: type.includes("json") ? await r.json() : Buffer.from(await r.arrayBuffer()), headers: r.headers };
  }
  async ok(method: string, path: string, data?: unknown) { const r = await this.call(method, path, data); if (r.status !== 200) throw new Error(`${method} ${path}: ${r.status} ${JSON.stringify(r.data)}`); return r.data; }
  async wait<T>(what: string, fn: () => Promise<T | null | undefined | false>, ms = 120_000): Promise<T> { for (const end = Date.now() + ms; Date.now() < end; await sleep(300)) { const v = await fn(); if (v) return v; } throw new Error(`Timed out: ${what}`); }
  /** Sends a prompt and waits until the run ends. */
  async ask(project: string, prompt: string, extra: object = {}) {
    const { id } = await this.ok("POST", `/projects/${project}/runs`, { prompt, ...extra });
    return this.wait(`run "${prompt}"`, async () => { const m = await this.ok("GET", `/projects/${project}/messages`), run = m.runs.find((r: any) => r.id === id); return !["QUEUED", "RUNNING"].includes(run.status) && { ...run, replies: m.messages.filter((x: any) => x.runId === id && x.role === "assistant").map((x: any) => x.content) as string[] }; });
  }
  async deploy(project: string, provider: string, versionId?: string) {
    const { id } = await this.ok("POST", `/projects/${project}/deployments`, { provider, versionId });
    return this.wait(`deploy to ${provider}`, async () => { const d = (await this.ok("GET", `/projects/${project}/deployments`)).deployments.find((x: any) => x.id === id); return ["LIVE", "FAILED"].includes(d.status) && d; });
  }
  file = async (project: string, path: string) => (await this.ok("GET", `/projects/${project}/file?${new URLSearchParams({ path })}`)) as { hash: string; text: string };
}
export async function newUser(plan = "free", verified = true) {
  const u = new User(`u${randomBytes(6).toString("hex")}@example.com`);
  await u.ok("POST", "/auth/register", { name: "Test User", email: u.email, password: "long enough password" });
  u.id = (await u.ok("GET", "/me")).user.id;
  if (verified) await sql('UPDATE "User" SET "emailVerified" = now() WHERE id = $1', [u.id]);
  if (plan !== "free") await sql(`INSERT INTO "Subscription" ("userId", "planId", status, provider, "updatedAt") VALUES ($1, $2, 'ACTIVE', 'manual', now())`, [u.id, plan]);
  return u;
}
/** Requests a preview or published site by hostname, as the reverse proxy would pass it on. */
export const visit = (url: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) => new Promise<{ status: number; body: string; headers: Record<string, any> }>((ok, fail) => {
  const u = new URL(url), r = request({ host: "127.0.0.1", port: GATEWAY, path: u.pathname + u.search, method: init.method ?? "GET", headers: { host: u.host, ...init.headers } }, (res) => { const p: Buffer[] = []; res.on("data", (c) => p.push(c)); res.on("end", () => ok({ status: res.statusCode!, body: Buffer.concat(p).toString(), headers: res.headers })); });
  r.on("error", fail); r.end(init.body);
});
