import { Resolver } from "node:dns/promises";
import { z } from "zod";
import { db, type Project } from "@/lib/db";
import { env, previewUrl, siteUrl } from "@/lib/env";
import { decrypt, encrypt, hostId } from "@/lib/crypto";
import { isText, slugify } from "@/lib/paths";
import { Plan } from "../agents/orchestrator";
import { configuredProviders } from "../ai/router";
import { creditsLeft, entitlement, requireFeature, requireRoom } from "../billing/plans";
import { DEPLOY_PROVIDERS } from "../deploy";
import { downloadRepo } from "../deploy/github";
import { ApiError } from "../errors";
import { INTEGRATIONS } from "../integrations";
import { enqueue } from "../jobs";
import { listFiles, loadAll, readFile, restoreVersion, snapshot, step, writeFiles, type Write } from "../projects/files";
import { APP_NOTES, appStarter, templateList, websiteTemplate } from "../projects/templates";
import { applyVisual, describe, OVERRIDES, VisualOp } from "../projects/visual";
import { guessRuntime, makeZip, readZip } from "../projects/zip";
import { authed, body, bytes, limit, project, requireProject, route } from "./router";

const name = z.string().trim().min(1, "Give the project a name").max(80);
const view = (p: Project) => ({ id: p.id, name: p.name, description: p.description, folder: p.folder, kind: p.kind, runtime: p.runtime, rev: p.rev, updatedAt: p.updatedAt, createdAt: p.createdAt, previewUrl: previewUrl(p.previewToken), siteUrl: p.publishedId ? siteUrl(p.siteSlug) : null, siteSlug: p.siteSlug });

async function create(ownerId: string, data: Pick<Project, "name" | "kind" | "runtime"> & Partial<Project>, files: Write[], label: string) {
  await requireRoom(ownerId, "projects");
  const p = await db.project.create({ data: { ownerId, previewToken: `p-${hostId()}`, siteSlug: `${slugify(data.name)}-${hostId(5)}`, ...data } });
  try { if (files.length) { await writeFiles(p.id, files, "import", label); await db.changeSet.deleteMany({ where: { projectId: p.id } }); await snapshot(p.id, label, ownerId); } }
  catch (e) { await db.project.delete({ where: { id: p.id } }); throw e; }
  return { id: p.id };
}

route("GET /templates", async () => ({ templates: templateList() }));
authed("GET /projects", async (c) => {
  const rows = await db.project.findMany({ where: { OR: [{ ownerId: c.user.id }, { members: { some: { userId: c.user.id } } }] }, orderBy: { updatedAt: "desc" }, include: { runs: { orderBy: { createdAt: "desc" }, take: 1, select: { status: true } }, deployments: { orderBy: { createdAt: "desc" }, take: 1, select: { status: true, url: true, provider: true } } } });
  return { projects: rows.map((p) => ({ ...view(p), shared: p.ownerId !== c.user.id, run: p.runs[0]?.status ?? null, deployment: p.deployments[0] ?? null })) };
});
authed("POST /projects", async (c) => {
  const b = await body(c, z.object({ name, kind: z.enum(["WEBSITE", "APP"]), template: z.string().max(40).optional() }));
  if (b.kind === "APP") {
    await requireFeature(c.user.id, "apps", "Building full-stack applications");
    return create(c.user.id, { name: b.name, kind: "APP", runtime: "NODE", notes: APP_NOTES }, appStarter(b.name), "Application starter");
  }
  const files = b.template ? websiteTemplate(b.template, b.name) : [];
  if (!files) throw new ApiError(404, "Template not found");
  return create(c.user.id, { name: b.name, kind: "WEBSITE", runtime: "STATIC" }, files, "Template");
});
const importFiles = async (userId: string, title: string, zip: Buffer) => {
  const { writes, skipped } = await readZip(zip), runtime = guessRuntime(writes.map((w) => w.path));
  if (runtime !== "STATIC") await requireFeature(userId, "apps", "Importing applications");
  return { ...(await create(userId, { name: title, kind: runtime === "STATIC" ? "WEBSITE" : "APP", runtime }, writes, "Imported")), skipped: skipped.slice(0, 50) };
};
authed("POST /projects/import", async (c) => {
  await limit(`import:${c.user.id}`, 20, 3600);
  return importFiles(c.user.id, name.parse(c.url.searchParams.get("name") ?? "Imported project"), await bytes(c, 60_000_000));
});
authed("POST /projects/import-github", async (c) => {
  const { repo } = await body(c, z.object({ repo: z.string().max(300).transform((r) => r.trim().replace(/^https:\/\/github\.com\//, "").replace(/(\.git)?\/?$/, "")).pipe(z.string().regex(/^[\w.-]+\/[\w.-]+$/, "Use the form owner/repository")) }));
  await limit(`import:${c.user.id}`, 20, 3600);
  const con = await db.connection.findUnique({ where: { userId_provider: { userId: c.user.id, provider: "github" } } });
  const zip = await downloadRepo(repo, con ? decrypt(con.secret) : undefined).catch((e) => { throw new ApiError(400, e.message); });
  return importFiles(c.user.id, repo.split("/")[1].slice(0, 80), zip);
});

project("GET ", "view", async ({ project: p, user }) => {
  const [files, sandbox, build, active, undo, redo, e, member, left] = await Promise.all([
    listFiles(p.id), db.sandbox.findUnique({ where: { projectId: p.id }, select: { status: true, error: true, rev: true } }), db.build.findFirst({ where: { projectId: p.id }, orderBy: { createdAt: "desc" }, select: { id: true, status: true, stages: true, createdAt: true, durationMs: true } }),
    db.run.findFirst({ where: { projectId: p.id, status: { in: ["QUEUED", "RUNNING", "WAITING"] } }, include: { tasks: { orderBy: { order: "asc" } } } }),
    db.changeSet.findFirst({ where: { projectId: p.id, undone: false }, orderBy: { id: "desc" }, select: { label: true } }), db.changeSet.findFirst({ where: { projectId: p.id, undone: true }, orderBy: { id: "asc" }, select: { label: true } }),
    entitlement(p.ownerId), db.projectMember.findUnique({ where: { projectId_userId: { projectId: p.id, userId: user.id } } }), creditsLeft(p.ownerId)]);
  return { project: view(p), files, sandbox, build, run: active, undo: undo?.label ?? null, redo: redo?.label ?? null, limits: e.limits, creditsLeft: left, access: p.ownerId === user.id ? "own" : member?.role === "EDITOR" ? "edit" : "view", aiReady: configuredProviders().length > 0 };
});
project("PATCH ", "edit", async (c) => { await db.project.update({ where: { id: c.project.id }, data: await body(c, z.object({ name, description: z.string().max(500), folder: z.string().trim().max(60) }).partial()) }); });
project("DELETE ", "own", async (c) => {
  if (await db.run.findFirst({ where: { projectId: c.project.id, status: { in: ["QUEUED", "RUNNING"] } } })) throw new ApiError(409, "Stop the running AI task first");
  await db.project.delete({ where: { id: c.project.id } });
  await enqueue("destroy", { projectId: c.project.id }, { projectId: c.project.id });
});
project("POST /duplicate", "view", async ({ project: p, user }) => {
  if (p.runtime !== "STATIC") await requireFeature(user.id, "apps", "Building full-stack applications");
  return create(user.id, { name: `${p.name.slice(0, 73)} (copy)`, kind: p.kind, runtime: p.runtime, notes: p.notes, description: p.description }, [...(await loadAll(p.id))].map(([path, content]) => ({ path, content })), "Copied project");
});

const source = async (p: Project, path: string) => { const f = await readFile(p.id, path); if (!f) throw new ApiError(404, "File not found"); return f; };
const bad = (e: unknown): never => { throw e instanceof ApiError ? e : new ApiError(400, (e as Error).message); };
project("GET /file", "view", async (c) => {
  const f = await source(c.project, c.url.searchParams.get("path") ?? "").catch(bad);
  return { path: f.path, hash: f.hash, size: f.data.length, text: isText(f.path) ? f.data.toString() : null };
});
project("PUT /file", "edit", async (c) => {
  const b = await body(c, z.object({ path: z.string(), text: z.string(), baseHash: z.string().nullable() }));
  await writeFiles(c.project.id, [{ path: b.path, content: b.text, baseHash: b.baseHash }], "code", `Edit ${b.path}`).catch(bad);
  return { hash: (await source(c.project, b.path)).hash };
});
project("DELETE /file", "edit", async (c) => { const path = c.url.searchParams.get("path") ?? ""; await writeFiles(c.project.id, [{ path, content: null }], "code", `Delete ${path}`).catch(bad); });
project("POST /rename", "edit", async (c) => {
  const b = await body(c, z.object({ from: z.string(), to: z.string() })), f = await source(c.project, b.from).catch(bad);
  await writeFiles(c.project.id, [{ path: b.to, content: f.data, baseHash: null }, { path: b.from, content: null }], "code", `Rename ${b.from}`).catch(bad);
});
const MAGIC: [string, RegExp][] = [["png", /^\x89PNG\r\n/], ["jpg", /^\xff\xd8\xff/], ["gif", /^GIF8[79]a/], ["webp", /^RIFF[\s\S]{4}WEBP/], ["ico", /^\x00\x00\x01\x00/], ["avif", /^[\s\S]{4}ftypavi[fs]/], ["svg", /^\s*(<\?xml[\s\S]{0,500})?(<!--[\s\S]{0,2000}?-->\s*)*(<!DOCTYPE svg[\s\S]{0,300}?>\s*)?<svg[\s>]/i], ["pdf", /^%PDF-/], ["woff2", /^wOF2/]];
project("POST /upload", "edit", async (c) => {
  const data = await bytes(c, 5 * 1024 * 1024), head = data.subarray(0, 4096).toString("latin1"), type = MAGIC.find(([, r]) => r.test(head))?.[0];
  if (!type) throw new ApiError(415, "Use a PNG, JPEG, GIF, WebP, AVIF, SVG, ICO, PDF or WOFF2 file");
  const base = slugify((c.url.searchParams.get("name") ?? "file").replace(/\.[^.]*$/, "")), taken = new Set((await listFiles(c.project.id)).map((f) => f.path));
  const dir = c.project.runtime === "STATIC" ? "assets" : "client/public/assets";
  let path = `${dir}/${base}.${type}`;
  for (let i = 2; taken.has(path); i++) path = `${dir}/${base}-${i}.${type}`;
  await writeFiles(c.project.id, [{ path, content: data }], "code", `Upload ${path}`);
  return { path };
});
project("GET /search", "view", async (c) => {
  const q = (c.url.searchParams.get("q") ?? "").toLowerCase(), out: { path: string; line: number; text: string }[] = [];
  if (q.length < 2) return { results: [] };
  for (const [path, d] of await loadAll(c.project.id)) if (isText(path) && !path.endsWith("package-lock.json")) d.toString().split("\n").forEach((l, i) => { if (out.length < 200 && l.toLowerCase().includes(q)) out.push({ path, line: i + 1, text: l.trim().slice(0, 160) }); });
  return { results: out };
});
project("GET /download", "view", async ({ project: p }) => {
  await requireFeature(p.ownerId, "export", "Downloading source code");
  return new Response(new Uint8Array(await makeZip(await loadAll(p.id))), { headers: { "content-type": "application/zip", "content-disposition": `attachment; filename="${slugify(p.name)}.zip"` } });
});

project("POST /visual", "edit", async (c) => {
  const b = await body(c, z.object({ path: z.string(), rev: z.number(), edit: VisualOp }));
  if (c.project.runtime !== "STATIC") throw new ApiError(400, "Direct visual editing is for websites. Describe the change to the AI instead.");
  if (b.rev !== c.project.rev) throw new ApiError(409, "The page has changed. Select the element again.", "conflict");
  const f = await source(c.project, b.path).catch(bad), css = await readFile(c.project.id, OVERRIDES);
  const next = applyVisual(f.path, f.data.toString(), css?.data.toString() ?? "", b.edit);
  await writeFiles(c.project.id, [{ path: f.path, content: next.html, baseHash: f.hash }, ...(next.css || css ? [{ path: OVERRIDES, content: next.css, baseHash: css?.hash ?? null }] : [])], "visual", { text: "Edit text", attrs: "Edit link or image", style: "Change style", delete: "Remove element", duplicate: "Duplicate element", move: "Move element", insert: "Add section" }[b.edit.op]);
});
project("POST /undo", "edit", async (c) => { await idle(c.project.id); return { done: await step(c.project.id, "undo") }; });
project("POST /redo", "edit", async (c) => { await idle(c.project.id); return { done: await step(c.project.id, "redo") }; });
async function idle(projectId: string) { if (await db.run.findFirst({ where: { projectId, status: { in: ["QUEUED", "RUNNING"] } } })) throw new ApiError(409, "Wait for the AI to finish, or stop it first"); }

project("GET /versions", "view", async (c) => {
  const { limits } = await entitlement(c.project.ownerId);
  return { full: limits.history, versions: (await db.version.findMany({ where: { projectId: c.project.id }, orderBy: { number: "desc" }, take: limits.history ? 200 : 3, select: { id: true, number: true, label: true, createdAt: true } })).map((v) => ({ ...v, published: v.id === c.project.publishedId })) };
});
project("POST /versions", "edit", async (c) => { const b = await body(c, z.object({ label: z.string().trim().min(1).max(120) })); return { number: (await snapshot(c.project.id, b.label, c.user.id)).number }; });
project("POST /versions/:version/restore", "edit", async (c) => {
  await idle(c.project.id);
  const { limits } = await entitlement(c.project.ownerId);
  if (!limits.history && !(await db.version.findMany({ where: { projectId: c.project.id }, orderBy: { number: "desc" }, take: 3, select: { id: true } })).some((v) => v.id === c.params.version)) throw new ApiError(402, "Full version history is included from the Professional plan.", "upgrade");
  await restoreVersion(c.project.id, c.params.version, c.user.id);
});

project("GET /messages", "view", async (c) => {
  const messages = (await db.chatMessage.findMany({ where: { projectId: c.project.id }, orderBy: { createdAt: "desc" }, take: 100 })).reverse();
  const runs = await db.run.findMany({ where: { id: { in: messages.flatMap((m) => m.runId ?? []) } }, include: { tasks: { orderBy: { order: "asc" } } } });
  const last = await db.runEvent.findFirst({ where: { projectId: c.project.id }, orderBy: { id: "desc" }, select: { id: true } });
  return { messages, cursor: last?.id ?? 0, runs: runs.map((r) => ({ id: r.id, status: r.status, credits: r.credits, plan: Plan.safeParse(r.plan).data ?? null, question: r.question, verification: r.verification, tasks: r.tasks.map((t) => ({ id: t.id, agent: t.agent, title: t.title, status: t.status })) })) };
});
project("POST /runs", "edit", async (c) => {
  const b = await body(c, z.object({ prompt: z.string().trim().min(2, "Describe what you want").max(12_000), selection: z.object({ path: z.string().max(240).nullable(), index: z.number().int().nullable(), html: z.string().max(3000) }).optional(), confirm: z.boolean().default(false) }));
  await limit(`run:${c.user.id}`, 30, 600);
  if (!c.user.emailVerified && process.env.REQUIRE_VERIFIED_EMAIL !== "0") throw new ApiError(403, "Confirm your email address first. We sent you a link.", "verify");
  if (!configuredProviders().length) throw new ApiError(503, "No AI provider is configured yet. An administrator needs to add an API key.", "no_ai");
  if ((await creditsLeft(c.project.ownerId)) <= 0) throw new ApiError(402, "All AI credits for this month are used. Upgrade to continue.", "credits");
  let selection: { path: string; html: string } | undefined;
  if (b.selection) {
    const f = b.selection.path && b.selection.index !== null ? await readFile(c.project.id, b.selection.path).catch(() => null) : null;
    selection = { path: b.selection.path ?? "", html: (f && describe(f.data.toString(), b.selection.index!)) || b.selection.html };
  }
  const { limits } = await entitlement(c.project.ownerId);
  return db.$transaction(async (tx) => {
    const waiting = await tx.run.findFirst({ where: { projectId: c.project.id, status: "WAITING" } });
    if (waiting) await tx.run.update({ where: { id: waiting.id }, data: { status: "SUCCEEDED", finishedAt: new Date() } });
    const prompt = waiting && b.confirm ? `${waiting.prompt}\n\nThe user confirmed that this may remove stored data: ${(waiting.question as { statement?: string })?.statement ?? ""}` : b.prompt;
    const run = await tx.run.create({ data: { projectId: c.project.id, userId: c.user.id, prompt, selection, allowDestructive: !!waiting && b.confirm } });
    await tx.chatMessage.create({ data: { projectId: c.project.id, runId: run.id, role: "user", content: b.prompt } });
    await enqueue("run", { runId: run.id }, { projectId: c.project.id, priority: limits.priority }, tx);
    return { id: run.id };
  }).catch((e) => { if (e.code === "P2002") throw new ApiError(409, "The AI is already working on this project"); throw e; });
});
project("POST /cancel", "edit", async (c) => {
  await db.run.updateMany({ where: { projectId: c.project.id, status: "RUNNING" }, data: { cancelRequested: true } });
  await db.run.updateMany({ where: { projectId: c.project.id, status: { in: ["QUEUED", "WAITING"] } }, data: { status: "CANCELLED", finishedAt: new Date() } });
});

const streams = new Map<string, number>();
project("GET /events", "view", async (c) => {
  const open = streams.get(c.user.id) ?? 0;
  if (open >= 12) throw new ApiError(429, "Too many open project windows");
  streams.set(c.user.id, open + 1);
  const release = () => { const n = (streams.get(c.user.id) ?? 1) - 1; if (n > 0) streams.set(c.user.id, n); else streams.delete(c.user.id); };
  let after = BigInt(/^\d+$/.test(c.url.searchParams.get("after") ?? "") ? c.url.searchParams.get("after")! : 0), state = "", closed = false;
  const id = c.project.id, enc = new TextEncoder(), started = Date.now();
  return new Response(new ReadableStream({
    async start(ctl) {
      const send = (type: string, data: unknown) => { try { ctl.enqueue(enc.encode(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`)); } catch { closed = true; } };
      let ticks = 0;
      // Ends after 5 minutes; the browser reconnects, and access is checked again.
      while (!closed && !c.req.signal.aborted && Date.now() - started < 300_000) {
        try {
          const events = await db.runEvent.findMany({ where: { projectId: id, id: { gt: after } }, orderBy: { id: "asc" }, take: 200 });
          for (const e of events) { after = e.id; send("run", { id: Number(e.id), runId: e.runId, type: e.type, data: e.data }); }
          const [p, s, b, r, d] = await Promise.all([db.project.findUnique({ where: { id }, select: { rev: true } }), db.sandbox.findUnique({ where: { projectId: id }, select: { status: true, rev: true } }), db.build.findFirst({ where: { projectId: id }, orderBy: { createdAt: "desc" }, select: { id: true, status: true, stages: true } }), db.run.findFirst({ where: { projectId: id }, orderBy: { createdAt: "desc" }, select: { id: true, status: true } }), db.deployment.findFirst({ where: { projectId: id }, orderBy: { createdAt: "desc" }, select: { id: true, status: true } })]);
          if (!p) break;
          const now = JSON.stringify([p, s, b, r, d]);
          if (now !== state) { state = now; send("state", { rev: p.rev, sandbox: s, build: b, run: r, deployment: d }); }
          if (++ticks % 25 === 0) { try { ctl.enqueue(enc.encode(": ping\n\n")); } catch { closed = true; } }
        } catch { break; }
        await new Promise((ok) => setTimeout(ok, 600));
      }
      release();
      try { ctl.close(); } catch { /* already closed */ }
    },
    cancel() { closed = true; },
  }), { headers: { "content-type": "text/event-stream", "cache-control": "no-store, no-transform", "x-accel-buffering": "no" } });
});

project("POST /build", "edit", async (c) => {
  if (c.project.runtime !== "STATIC") await requireFeature(c.project.ownerId, "apps", "Running applications");
  await requireRoom(c.project.ownerId, "builds");
  if (await db.build.findFirst({ where: { projectId: c.project.id, status: { in: ["QUEUED", "RUNNING"] } } })) throw new ApiError(409, "A build is already in progress");
  const { limits } = await entitlement(c.project.ownerId), b = await db.build.create({ data: { projectId: c.project.id, userId: c.user.id } });
  await enqueue("build", { buildId: b.id }, { projectId: c.project.id, priority: limits.priority });
  return { id: b.id };
});
project("POST /stop", "edit", async (c) => { await enqueue("stop", { projectId: c.project.id }, { projectId: c.project.id }); });
project("GET /builds", "view", async (c) => ({ builds: await db.build.findMany({ where: { projectId: c.project.id }, orderBy: { createdAt: "desc" }, take: 20 }) }));

const KEY = z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/, "Use capital letters, numbers and underscores");
const RESERVED = /^(PATH|HOME|PORT|HOST|NODE_.*|LD_.*|HTTPS?_PROXY|NO_PROXY|APP_URL|DOCKER_.*)$/;
project("GET /settings", "edit", async (c) => {
  const [vars, ints, domains, members] = await Promise.all([db.envVar.findMany({ where: { projectId: c.project.id }, select: { key: true, updatedAt: true }, orderBy: { key: "asc" } }), db.projectIntegration.findMany({ where: { projectId: c.project.id } }), db.customDomain.findMany({ where: { projectId: c.project.id } }), db.projectMember.findMany({ where: { projectId: c.project.id }, include: { user: { select: { id: true, name: true, email: true } } } })]);
  return { env: vars, integrations: ints.map((i) => i.type), domains: domains.map((d) => ({ ...d, target: new URL(siteUrl(c.project.siteSlug)).hostname })), members: members.map((m) => ({ ...m.user, role: m.role })), catalog: Object.entries(INTEGRATIONS).map(([type, { hosts: _h, guide: _g, ...i }]) => ({ type, ...i })) };
});
project("PUT /env", "edit", async (c) => {
  const b = await body(c, z.object({ key: KEY, value: z.string().min(1).max(8000) }));
  if (RESERVED.test(b.key)) throw new ApiError(400, `${b.key} is set by the platform`);
  const value = encrypt(b.value);
  await db.envVar.upsert({ where: { projectId_key: { projectId: c.project.id, key: b.key } }, create: { projectId: c.project.id, key: b.key, value }, update: { value } });
});
project("DELETE /env/:key", "edit", async (c) => { await db.envVar.deleteMany({ where: { projectId: c.project.id, key: c.params.key } }); });
project("PUT /integrations/:type", "edit", async (c) => {
  await requireFeature(c.project.ownerId, "integrations", "Integrations");
  const def = Object.hasOwn(INTEGRATIONS, c.params.type) ? INTEGRATIONS[c.params.type] : null, { values } = await body(c, z.object({ values: z.record(z.string(), z.string().max(8000)) }));
  if (!def) throw new ApiError(404, "Integration not found");
  const have = new Set((await db.envVar.findMany({ where: { projectId: c.project.id }, select: { key: true } })).map((v) => v.key));
  for (const f of def.fields) if (!f.optional && !values[f.key]?.trim() && !have.has(f.key)) throw new ApiError(400, `${f.label} is required`);
  await db.$transaction([...def.fields.filter((f) => values[f.key]?.trim()).map((f) => { const value = encrypt(values[f.key].trim()); return db.envVar.upsert({ where: { projectId_key: { projectId: c.project.id, key: f.key } }, create: { projectId: c.project.id, key: f.key, value }, update: { value } }); }),
    db.projectIntegration.upsert({ where: { projectId_type: { projectId: c.project.id, type: c.params.type } }, create: { projectId: c.project.id, type: c.params.type }, update: {} })]);
});
project("DELETE /integrations/:type", "edit", async (c) => {
  const def = Object.hasOwn(INTEGRATIONS, c.params.type) ? INTEGRATIONS[c.params.type] : null;
  await db.projectIntegration.deleteMany({ where: { projectId: c.project.id, type: c.params.type } });
  if (def) await db.envVar.deleteMany({ where: { projectId: c.project.id, key: { in: def.fields.map((f) => f.key) } } });
});
project("POST /preview-link", "own", async (c) => { const p = await db.project.update({ where: { id: c.project.id }, data: { previewToken: `p-${hostId()}` } }); return { previewUrl: previewUrl(p.previewToken) }; });
project("PUT /site-slug", "own", async (c) => {
  const { slug } = await body(c, z.object({ slug: z.string().toLowerCase().regex(/^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/, "Use 3 to 40 letters, numbers and hyphens") }));
  if (["www", "app", "api", "admin", "mail", "preview", "sites", "status", "support", "help", "login"].includes(slug)) throw new ApiError(409, "That address is reserved");
  await db.project.update({ where: { id: c.project.id }, data: { siteSlug: slug } }).catch((e) => { throw e.code === "P2002" ? new ApiError(409, "That address is taken") : e; });
});

project("POST /members", "own", async (c) => {
  const b = await body(c, z.object({ email: z.email().transform((e) => e.toLowerCase()), role: z.enum(["VIEWER", "EDITOR"]) }));
  const { limits, planName } = await entitlement(c.project.ownerId), u = await db.user.findUnique({ where: { email: b.email } });
  if ((await db.projectMember.count({ where: { projectId: c.project.id } })) >= limits.members) throw new ApiError(402, limits.members ? `The ${planName} plan allows ${limits.members} collaborators` : "Collaborators are included from the Business plan.", "upgrade");
  if (!u || u.id === c.user.id) throw new ApiError(404, "No other account uses that email. Ask them to register first.");
  await db.projectMember.upsert({ where: { projectId_userId: { projectId: c.project.id, userId: u.id } }, create: { projectId: c.project.id, userId: u.id, role: b.role }, update: { role: b.role } });
});
project("DELETE /members/:user", "own", async (c) => { await db.projectMember.deleteMany({ where: { projectId: c.project.id, userId: c.params.user } }); });
authed("POST /projects/:id/leave", async (c) => { await requireProject(c.user, c.params.id, "view"); await db.projectMember.deleteMany({ where: { projectId: c.params.id, userId: c.user.id } }); });

project("POST /domains", "own", async (c) => {
  await requireFeature(c.project.ownerId, "customDomain", "Custom domains");
  const { hostname } = await body(c, z.object({ hostname: z.string().trim().toLowerCase().max(253).regex(/^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/, "Enter a domain such as www.example.com") }));
  if ([env.previewDomain, env.sitesDomain, new URL(env.appUrl).host].some((d) => { const h = d.replace(/:\d+$/, ""); return hostname === h || hostname.endsWith(`.${h}`); })) throw new ApiError(400, "That domain belongs to the platform");
  await db.customDomain.create({ data: { projectId: c.project.id, hostname, verifyToken: `aib-verify-${hostId(28)}` } }).catch((e) => { throw e.code === "P2002" ? new ApiError(409, "That domain is already added") : e; });
});
project("POST /domains/:domain/verify", "own", async (c) => {
  await limit(`dns:${c.user.id}`, 30, 600);
  const d = await db.customDomain.findFirst({ where: { id: c.params.domain, projectId: c.project.id } });
  if (!d) throw new ApiError(404, "Domain not found");
  const r = new Resolver({ timeout: 4000, tries: 2 });
  const txt = (await r.resolveTxt(`_aib.${d.hostname}`).catch(() => [])).map((x) => x.join(""));
  if (!txt.includes(d.verifyToken)) throw new ApiError(400, `The TXT record at _aib.${d.hostname} was not found yet. DNS changes can take an hour or more.`);
  await db.customDomain.update({ where: { id: d.id }, data: { verifiedAt: new Date() } }).catch((e) => { throw e.code === "P2002" ? new ApiError(409, "Another project already uses this domain") : e; });
});
project("DELETE /domains/:domain", "own", async (c) => { await db.customDomain.deleteMany({ where: { id: c.params.domain, projectId: c.project.id } }); });

project("GET /deployments", "view", async (c) => ({ deployments: await db.deployment.findMany({ where: { projectId: c.project.id }, orderBy: { createdAt: "desc" }, take: 30 }), publishedId: c.project.publishedId, connections: (await db.connection.findMany({ where: { userId: c.user.id }, select: { provider: true } })).map((x) => x.provider) }));
project("POST /deployments", "edit", async (c) => {
  const b = await body(c, z.object({ provider: z.enum(DEPLOY_PROVIDERS), versionId: z.string().optional() }));
  if (b.provider === "github") await requireFeature(c.project.ownerId, "github", "GitHub export");
  else if (b.provider !== "platform") await requireFeature(c.project.ownerId, "deploy", "Deploying to other hosts");
  await limit(`deploy:${c.user.id}`, 30, 3600);
  if (await db.deployment.findFirst({ where: { projectId: c.project.id, status: { in: ["QUEUED", "RUNNING"] } } })) throw new ApiError(409, "A deployment is already in progress");
  if (!b.versionId) {
    await idle(c.project.id);
    const last = await db.build.findFirst({ where: { projectId: c.project.id }, orderBy: { createdAt: "desc" } });
    if (b.provider !== "github" && c.project.runtime !== "STATIC" && (last?.status !== "PASSED" || last.rev !== c.project.rev)) throw new ApiError(409, last?.status === "PASSED" ? "The files changed since the last build. Run the project again, then deploy." : "Run the project first. Only a build that passes its checks can be deployed.", "checks");
    if (b.provider !== "github" && c.project.runtime === "STATIC") {
      const { validateStatic } = await import("../projects/validate");
      const errors = (await validateStatic(await loadAll(c.project.id), "STATIC")).filter((p) => p.severity === "error");
      if (errors.length) throw new ApiError(409, `Fix ${errors.length} problem${errors.length > 1 ? "s" : ""} before publishing. First: ${errors[0].path}: ${errors[0].message}`, "checks");
    }
  }
  // An earlier version may be published again only if its checks passed when it was first published.
  else if (b.provider !== "github" && !(await db.deployment.findFirst({ where: { projectId: c.project.id, versionId: b.versionId, provider: { not: "github" } } }))) throw new ApiError(409, "That version was never published. Restore it first, then publish.", "checks");
  const v = b.versionId ? await db.version.findFirst({ where: { id: b.versionId, projectId: c.project.id } }) : await snapshot(c.project.id, "Published", c.user.id);
  if (!v) throw new ApiError(404, "Version not found");
  // An edit saved while this request ran was not checked.
  if (!b.versionId && (await db.project.findUniqueOrThrow({ where: { id: c.project.id } })).rev !== c.project.rev) throw new ApiError(409, "The files changed just now. Please try again.");
  const d = await db.deployment.create({ data: { projectId: c.project.id, userId: c.user.id, versionId: v.id, provider: b.provider } });
  await enqueue("deploy", { deploymentId: d.id }, { projectId: c.project.id });
  return { id: d.id };
});
project("POST /unpublish", "own", async (c) => { await db.project.update({ where: { id: c.project.id }, data: { publishedId: null } }); });
project("GET /forms", "edit", async (c) => ({ submissions: await db.formSubmission.findMany({ where: { projectId: c.project.id }, orderBy: { createdAt: "desc" }, take: 200 }) }));
project("DELETE /forms/:form", "edit", async (c) => { await db.formSubmission.deleteMany({ where: { projectId: c.project.id, id: c.params.form } }); });
