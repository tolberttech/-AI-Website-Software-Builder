import { z } from "zod";
import type { Project, User } from "@/lib/db";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { sessionUser } from "../auth";
import { ApiError } from "../errors";
import { reportError } from "../log";
import { hit } from "../ratelimit";

export type Ctx = { req: Request; url: URL; params: Record<string, string>; ip: string; user: User | null };
type AuthCtx = Omit<Ctx, "user"> & { user: User };
type Route = { method: string; parts: string[]; run: (c: Ctx) => Promise<unknown> };
const routes: Route[] = [];

export const route = (spec: string, run: (c: Ctx) => Promise<unknown>) => {
  const [method, path] = spec.split(" ");
  routes.push({ method, parts: path.split("/").filter(Boolean), run });
};
export const authed = (spec: string, run: (c: AuthCtx) => Promise<unknown>) => route(spec, (c) => { if (!c.user) throw new ApiError(401, "Please sign in"); return run(c as AuthCtx); });

type Access = "view" | "edit" | "own";
/** The only way routes load a project. Missing and forbidden look the same to the caller. */
export async function requireProject(user: User, id: string, access: Access): Promise<Project> {
  const p = await db.project.findUnique({ where: { id }, include: { members: { where: { userId: user.id } } } });
  if (!p) throw new ApiError(404, "Project not found");
  const { members, ...project } = p;
  if (project.ownerId === user.id) return project;
  if (!members[0]) throw new ApiError(404, "Project not found");
  if (access === "own") throw new ApiError(403, "Only the project owner can do that");
  if (access === "edit" && members[0].role !== "EDITOR") throw new ApiError(403, "You have view-only access to this project");
  return project;
}
/** Project route: `spec` is relative to /projects/:id. */
export const project = (spec: string, access: Access, run: (c: AuthCtx & { project: Project }) => Promise<unknown>) => {
  const [method, path = ""] = spec.split(" ");
  authed(`${method} /projects/:id${path}`, async (c) => run({ ...c, project: await requireProject(c.user, c.params.id, access) }));
};
const RANK = { USER: 0, SUPPORT: 1, ADMIN: 2, SUPER_ADMIN: 3 };
export const staff = (spec: string, min: "SUPPORT" | "ADMIN" | "SUPER_ADMIN", run: (c: AuthCtx) => Promise<unknown>) =>
  authed(spec, (c) => { if (RANK[c.user.role] < RANK[min]) throw new ApiError(404, "Not found"); return run(c); });

export async function body<T extends z.ZodType>(c: { req: Request }, schema: T): Promise<z.infer<T>> {
  let data: unknown;
  try { data = JSON.parse(new TextDecoder().decode(await bytes(c, 8_000_000))); } catch (e) { if (e instanceof ApiError) throw e; throw new ApiError(400, "The request is not valid JSON"); }
  const r = schema.safeParse(data);
  if (!r.success) throw new ApiError(400, r.error.issues.map((i) => `${i.path.length ? `${i.path.join(".")}: ` : ""}${i.message}`).join(". "));
  return r.data;
}
export async function bytes(c: { req: Request }, max: number) {
  const reader = c.req.body?.getReader(), parts: Uint8Array[] = [];
  for (let n = 0; reader;) {
    const { done, value } = await reader.read();
    if (done) break;
    if ((n += value.length) > max) { await reader.cancel(); throw new ApiError(413, `Uploads can be at most ${Math.round(max / 1e6)} MB`); }
    parts.push(value);
  }
  return Buffer.concat(parts);
}
export async function limit(key: string, max: number, seconds: number) {
  if (!(await hit(key, max, seconds))) throw new ApiError(429, "Too many requests. Please wait a little and try again.");
}

const json = (data: unknown, status = 200, headers?: HeadersInit) => new Response(JSON.stringify(data, (_, v) => (typeof v === "bigint" ? Number(v) : v)), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...headers } });
export class WithHeaders { constructor(public data: unknown, public headers: HeadersInit) {} }

export async function dispatch(req: Request): Promise<Response> {
  const url = new URL(req.url), parts = url.pathname.replace(/^\/api/, "").split("/").filter(Boolean);
  try {
    const write = !["GET", "HEAD"].includes(req.method), hook = parts[0] === "webhooks";
    // Webhooks are authenticated by signature; every other write must come from our own pages.
    if (write && !hook && req.headers.get("origin") !== new URL(env.appUrl).origin) throw new ApiError(403, "Request blocked");
    const ip = (env.trustProxy && req.headers.get("x-forwarded-for")?.split(",").pop()?.trim()) || "direct";
    for (const r of routes) {
      if (r.method !== req.method || r.parts.length !== parts.length) continue;
      const params: Record<string, string> = {};
      if (!r.parts.every((p, i) => (p.startsWith(":") ? ((params[p.slice(1)] = decodeURIComponent(parts[i])), true) : p === parts[i]))) continue;
      const user = hook ? null : await sessionUser(req.headers.get("cookie"));
      if (user && write) await limit(`write:${user.id}`, 300, 60);
      const out = await r.run({ req, url, params, ip, user });
      return out instanceof Response ? out : out instanceof WithHeaders ? json(out.data, 200, out.headers) : json(out ?? { ok: true });
    }
    throw new ApiError(404, "Not found");
  } catch (e) {
    if (e instanceof ApiError) return json({ error: e.message, code: e.code }, e.status, e.status === 413 ? { connection: "close" } : undefined); // The rest of the upload was not read.
    if (e instanceof URIError) return json({ error: "Not found" }, 404);
    await reportError("api", e);
    return json({ error: "Something went wrong on our side. Please try again." }, 500);
  }
}
