import { createHash } from "node:crypto";
import { db } from "@/lib/db";
import { decrypt } from "@/lib/crypto";
import { siteUrl } from "@/lib/env";
import { isText, slugify } from "@/lib/paths";
import { loadManifest, type Manifest } from "../projects/files";
import { projectEnv } from "../sandbox/sandbox";
import { pushToGithub } from "./github";

export const DEPLOY_PROVIDERS = ["platform", "netlify", "vercel", "github"] as const;
export type DeployProvider = (typeof DEPLOY_PROVIDERS)[number];

export async function http(url: string, init: RequestInit & { token: string; json?: unknown }) {
  const { token, json, ...rest } = init;
  const r = await fetch(url, { ...rest, headers: { authorization: `Bearer ${token}`, ...(json ? { "content-type": "application/json" } : {}), "user-agent": "ai-builder", ...(rest.headers as object) }, body: json ? JSON.stringify(json) : rest.body, signal: AbortSignal.timeout(60_000) });
  const text = await r.text();
  let data: Record<string, unknown> = {};
  try { data = JSON.parse(text); } catch { /* not JSON */ }
  if (!r.ok) {
    const e = data.error as { message?: string } | undefined;
    throw new Error(`${new URL(url).hostname} replied ${r.status}: ${String(e?.message ?? data.message ?? text).slice(0, 300)}`);
  }
  // Provider responses have many shapes; each caller reads only documented fields.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return data as any;
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Ctx = { projectId: string; name: string; files: Map<string, Buffer>; token: string; log: (s: string) => void; previousId?: string };

async function netlify(c: Ctx) {
  const api = process.env.NETLIFY_API ?? "https://api.netlify.com/api/v1";
  let site = c.previousId;
  if (site) await http(`${api}/sites/${site}`, { token: c.token }).catch(() => { site = undefined; });
  if (!site) { site = (await http(`${api}/sites`, { token: c.token, method: "POST", json: {} })).id as string; c.log("Created a Netlify site"); }
  const sha = new Map([...c.files].map(([p, d]) => [`/${p}`, createHash("sha1").update(d).digest("hex")]));
  const d = await http(`${api}/sites/${site}/deploys`, { token: c.token, method: "POST", json: { files: Object.fromEntries(sha) } });
  c.log(`Uploading ${d.required?.length ?? 0} changed files`);
  for (const hash of (d.required ?? []) as string[]) {
    const path = [...sha].find(([, h]) => h === hash)![0];
    await http(`${api}/deploys/${d.id}/files${path.split("/").map(encodeURIComponent).join("/")}`, { token: c.token, method: "PUT", headers: { "content-type": "application/octet-stream" }, body: new Uint8Array(c.files.get(path.slice(1))!) });
  }
  for (let i = 0; i < 100; i++) {
    const s = await http(`${api}/deploys/${d.id}`, { token: c.token });
    if (s.state === "ready") return { url: String(s.ssl_url ?? s.url), externalId: site };
    if (s.state === "error") throw new Error(`Netlify reported: ${s.error_message ?? "deployment failed"}`);
    await wait(2000);
  }
  throw new Error("Netlify did not confirm the deployment in time. Check your Netlify dashboard.");
}

async function vercel(c: Ctx, isApp: boolean) {
  const api = process.env.VERCEL_API ?? "https://api.vercel.com";
  const vars = isApp ? await projectEnv(c.projectId) : {};
  if (isApp && !vars.DATABASE_URL && c.files.get("aib.json")?.toString().match(/"database"\s*:\s*true/)) throw new Error("Add DATABASE_URL in Settings > Environment first. The preview database is for development only, so the live app needs its own PostgreSQL.");
  const name = `${slugify(c.name)}-${c.projectId.slice(-6)}`;
  const files = [...c.files].map(([file, d]) => ({ file, data: isText(file) ? d.toString("utf8") : d.toString("base64"), encoding: isText(file) ? "utf-8" : "base64" }));
  if (isApp) {
    await http(`${api}/v11/projects`, { token: c.token, method: "POST", json: { name } }).catch((e) => { if (!/replied 409/.test(e.message)) throw e; });
    const list = Object.entries(vars).map(([key, value]) => ({ key, value, type: "encrypted", target: ["production"] }));
    if (list.length) await http(`${api}/v10/projects/${name}/env?upsert=true`, { token: c.token, method: "POST", json: list });
    c.log(`Set ${list.length} environment variables`);
  }
  const d = await http(`${api}/v13/deployments`, { token: c.token, method: "POST", json: { name, files, target: "production", projectSettings: { framework: isApp ? "express" : null, buildCommand: isApp ? "npm run build" : null } } });
  c.log(`Vercel accepted deployment ${d.id}`);
  for (let i = 0; i < 200; i++) {
    const s = await http(`${api}/v13/deployments/${d.id}`, { token: c.token });
    if (s.readyState === "READY") return { url: `https://${s.alias?.[0] ?? s.url}`, externalId: d.id as string };
    if (["ERROR", "CANCELED"].includes(s.readyState)) throw new Error(`Vercel reported ${s.readyState}: ${s.errorMessage ?? "see the build log in Vercel"}`);
    await wait(3000);
  }
  throw new Error("Vercel did not confirm the deployment in time. Check your Vercel dashboard.");
}

/** A deployment becomes LIVE only after the provider confirms it. */
export async function executeDeployment(id: string) {
  const d = await db.deployment.findUniqueOrThrow({ where: { id }, include: { project: true } });
  if (d.status !== "QUEUED") return;
  let log = d.log;
  const say = (s: string) => { log += `${new Date().toISOString().slice(11, 19)} ${s}\n`; void db.deployment.updateMany({ where: { id, status: "RUNNING" }, data: { log } }).catch(() => {}); };
  await db.deployment.update({ where: { id }, data: { status: "RUNNING" } });
  try {
    const version = await db.version.findUniqueOrThrow({ where: { id: d.versionId } });
    const files = await loadManifest(version.manifest as Manifest), isApp = d.project.runtime !== "STATIC";
    let r: { url: string; externalId?: string };
    if (d.provider === "platform") {
      if (isApp) throw new Error("Applications need a hosting provider. Use Vercel, or export to GitHub and host with the included Dockerfile.");
      await db.project.update({ where: { id: d.projectId }, data: { publishedId: version.id } });
      r = { url: siteUrl(d.project.siteSlug) };
    } else {
      const c = await db.connection.findUnique({ where: { userId_provider: { userId: d.userId, provider: d.provider } } });
      if (!c) throw new Error(`Connect your ${d.provider} account first`);
      const prev = await db.deployment.findFirst({ where: { projectId: d.projectId, userId: d.userId, provider: d.provider, status: "LIVE" }, orderBy: { createdAt: "desc" } });
      const ctx: Ctx = { projectId: d.projectId, name: d.project.name, files, token: decrypt(c.secret), log: say, previousId: prev?.externalId ?? undefined };
      if (d.provider === "netlify" && isApp) throw new Error("Netlify is available for websites. Use Vercel or GitHub for applications.");
      r = d.provider === "netlify" ? await netlify(ctx) : d.provider === "vercel" ? await vercel(ctx, isApp) : await pushToGithub({ ...ctx, message: version.label });
    }
    say(d.provider === "github" ? "Pushed to GitHub" : "Live");
    await db.deployment.update({ where: { id }, data: { status: "LIVE", url: r.url, externalId: r.externalId, log, finishedAt: new Date() } });
  } catch (e) {
    say(`Failed: ${(e as Error).message}`);
    await db.deployment.update({ where: { id }, data: { status: "FAILED", error: (e as Error).message, log, finishedAt: new Date() } });
  }
}
