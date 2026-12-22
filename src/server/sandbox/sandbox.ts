import { readFileSync } from "node:fs";
import { chmod, mkdir, rm } from "node:fs/promises";
import { request } from "node:http";
import { join, resolve } from "node:path";
import { db } from "@/lib/db";
import { env, previewUrl } from "@/lib/env";
import { decrypt, encrypt, sha256, token } from "@/lib/crypto";
import { entitlement } from "../billing/plans";
import { allowedHosts } from "../integrations";
import { loadAll } from "../projects/files";
import { checkDependencies, validateStatic, type Problem } from "../projects/validate";
import { readConfig, type SandboxConfig } from "./config";
import { docker, must, tar } from "./docker";

export type Stage = { name: string; status: "passed" | "failed" | "skipped"; ms: number; note?: string };
export type Verification = { status: "PASSED" | "FAILED" | "UNAVAILABLE"; stages: Stage[]; problems: Problem[]; log: string; rev: number };

const names = (id: string) => ({ net: `aib-${id}`, app: `aib-${id}-app`, db: `aib-${id}-db`, relay: `aib-${id}-relay`, once: `aib-${id}-once`, vol: `aib-${id}-src`, dbVol: `aib-${id}-pg`, bakVol: `aib-${id}-bak` });
export const socketPath = (id: string) => join(env.sandbox.socketDir, id, "app.sock");
const RELAY = readFileSync("src/server/sandbox/relay.cjs", "utf8");
const LABEL = ["--label", "aib=1"];

const harden = (memMb: number) => [
  ...(env.sandbox.runtime ? ["--runtime", env.sandbox.runtime] : []),
  "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--pids-limit", "256", "--memory", `${memMb}m`, "--memory-swap", `${memMb}m`,
  "--cpus", env.sandbox.cpus, "--ulimit", "nofile=4096:4096", "--log-opt", "max-size=2m", "--log-opt", "max-file=1",
];
const untrusted = (memMb: number) => [...harden(memMb), "--read-only", "--tmpfs", "/tmp:rw,nosuid,nodev,size=256m,mode=1777", "--user", "1000:1000", "-e", "HOME=/tmp", "-w", "/app"];

let available: { ok: boolean; at: number } | null = null;
export async function dockerAvailable() {
  if (!env.sandbox.enabled) return false;
  if (available && Date.now() - available.at < 15_000) return available.ok;
  const ok = await docker(["version", "--format", "{{.Server.Version}}"], { timeoutMs: 5000 }).then((r) => r.code === 0 && parseInt(r.output) >= 28, () => false);
  available = { ok, at: Date.now() };
  return ok;
}

export async function stop(id: string) {
  const n = names(id);
  await docker(["rm", "-f", "-v", n.app, n.relay, n.once, n.db]);
  await docker(["network", "rm", n.net]);
  await rm(join(env.sandbox.socketDir, id), { recursive: true, force: true });
  await db.sandbox.updateMany({ where: { projectId: id }, data: { status: "STOPPED", rev: -1 } });
}
export async function destroy(id: string) {
  await stop(id);
  const n = names(id);
  await docker(["volume", "rm", "-f", n.vol, n.dbVol, n.bakVol, `aib-${id}-mig`]);
}

/** Environment passed by name only (`-e KEY`), so values never appear in process arguments. */
const envFlags = (vars: Record<string, string>) => Object.keys(vars).flatMap((k) => ["-e", k]);

type Ctx = { id: string; memMb: number; image: string; vars: Record<string, string>; log: (s: string) => void };

async function runOnce(c: Ctx, cmd: string, opts: { network: string; timeoutMs: number; vars?: Record<string, string>; extra?: string[] }) {
  const n = names(c.id);
  await docker(["rm", "-f", n.once]);
  c.log(`\n$ ${cmd}\n`);
  const vars = opts.vars ?? {};
  const r = await docker(["run", "--rm", "--name", n.once, ...LABEL, ...untrusted(Math.max(c.memMb, 1024)), "--network", opts.network, "-v", `${n.vol}:/app:nocopy`, ...envFlags(vars), ...(opts.extra ?? []), "--entrypoint", "sh", c.image, "-c", cmd],
    { timeoutMs: opts.timeoutMs, env: vars, onOutput: c.log });
  if (r.timedOut) { await docker(["rm", "-f", n.once]); c.log(`\nStopped after ${opts.timeoutMs / 1000}s time limit\n`); }
  return r;
}

async function syncFiles(c: Ctx, files: Map<string, Buffer>) {
  const n = names(c.id);
  await must(["volume", "create", ...LABEL, n.vol]);
  await must(["run", "--rm", ...LABEL, "--cap-drop", "ALL", "--cap-add", "CHOWN", "--user", "0", "--network", "none", "-v", `${n.vol}:/app:nocopy`, "--entrypoint", "chown", c.image, "1000:1000", "/app"]);
  // Dependencies are kept between builds; every other file is replaced.
  await must(["run", "--rm", "-i", ...LABEL, ...untrusted(256), "--network", "none", "-v", `${n.vol}:/app:nocopy`, "--entrypoint", "sh", c.image, "-c",
    "find /app -mindepth 1 -maxdepth 1 ! -name node_modules ! -name vendor ! -name .venv ! -name .aib-deps -exec rm -rf {} + && tar -xf - -C /app"], { input: tar(files), timeoutMs: 90_000 });
}

const INSTALL: Record<string, { file: string; lock?: string; cmd: (hasLock: boolean) => string }> = {
  // Lifecycle scripts stay off: this is the only step with network access.
  NODE: { file: "package.json", lock: "package-lock.json", cmd: (l) => `${l ? "npm ci" : "npm install"} --ignore-scripts --no-fund --no-audit --include=dev --cache /tmp/npm` },
  PYTHON: { file: "requirements.txt", cmd: () => "python3 -m venv .venv && .venv/bin/pip install --only-binary=:all: --no-cache-dir -r requirements.txt" },
  PHP: { file: "composer.json", lock: "composer.lock", cmd: () => "composer install --no-scripts --no-plugins --no-interaction --prefer-dist" },
};

function health(socket: string, path: string): Promise<number | null> {
  return new Promise((ok) => {
    const r = request({ socketPath: socket, path, method: "GET", timeout: 4000, headers: { host: "health.local" } }, (res) => { res.resume(); ok(res.statusCode ?? null); });
    r.on("error", () => ok(null)); r.on("timeout", () => { r.destroy(); ok(null); }); r.end();
  });
}

async function startDb(c: Ctx, secret: string) {
  const n = names(c.id);
  if ((await docker(["inspect", "-f", "{{.State.Running}}", n.db])).output.trim() !== "true") {
    await docker(["rm", "-f", n.db]);
    const vars = { POSTGRES_USER: "app", POSTGRES_DB: "app", POSTGRES_PASSWORD: secret };
    await must(["volume", "create", ...LABEL, n.dbVol]);
    await must(["run", "-d", "--name", n.db, ...LABEL, ...harden(256), "--cap-add", "CHOWN", "--cap-add", "SETUID", "--cap-add", "SETGID", "--cap-add", "FOWNER", "--cap-add", "DAC_OVERRIDE",
      "--network", n.net, "--network-alias", "db", "-v", `${n.dbVol}:/var/lib/postgresql/data`, ...envFlags(vars), env.sandbox.pgImage, "postgres", "-c", "shared_buffers=32MB", "-c", "max_connections=40"], { env: vars });
  }
  for (let i = 0; i < 60; i++) {
    if ((await docker(["exec", n.db, "pg_isready", "-h", "127.0.0.1", "-U", "app", "-d", "app"])).code === 0) return;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`The project database did not start: ${(await docker(["logs", "--tail", "20", n.db])).output}`);
}

/** Dumps the project database before code with new migrations runs. The five latest dumps are kept. */
async function backupDb(c: Ctx) {
  const n = names(c.id);
  // Connections from inside the database container are trusted by the postgres image.
  const r = await docker(["exec", n.db, "pg_dump", "-h", "127.0.0.1", "-U", "app", "-Fc", "-f", "/tmp/aib.dump", "app"], { timeoutMs: 120_000 });
  if (r.code !== 0) throw new Error("The project database could not be backed up, so the new migrations were not applied");
  await must(["volume", "create", ...LABEL, n.bakVol]);
  const file = `${new Date().toISOString().replace(/[:.]/g, "-")}.dump`;
  const data = await must(["exec", n.db, "sh", "-c", "base64 /tmp/aib.dump && rm -f /tmp/aib.dump"], { maxOutput: 200_000_000 });
  await must(["run", "--rm", "-i", ...LABEL, "--network", "none", "--user", "0", "-v", `${n.bakVol}:/bak`, "--entrypoint", "sh", c.image, "-c", `base64 -d > /bak/${file} && ls -1t /bak | tail -n +6 | while read f; do rm -f "/bak/$f"; done`], { input: Buffer.from(data), timeoutMs: 60_000 });
  c.log(`\nDatabase backed up before migrations (${file})\n`);
}

export async function projectEnv(id: string) {
  return Object.fromEntries((await db.envVar.findMany({ where: { projectId: id } })).map((v) => [v.key, decrypt(v.value)]));
}

/**
 * Validates, installs, builds, tests and starts a project. Every status comes from an exit code
 * or an HTTP response. On success the app is left running for the preview.
 */
export async function verify(id: string, opts: { onLog?: (s: string) => void; onStage?: (s: Stage[]) => void; test?: boolean } = {}): Promise<Verification> {
  const project = await db.project.findUniqueOrThrow({ where: { id } });
  const files = await loadAll(id);
  const stages: Stage[] = [];
  let log = "", problems: Problem[] = [];
  const out = (s: string) => { log = (log + s).slice(-150_000); opts.onLog?.(s); };
  const stage = async (name: string, fn: () => Promise<{ ok: boolean; note?: string } | "skipped">) => {
    const t = Date.now();
    let r: Awaited<ReturnType<typeof fn>>;
    try { r = await fn(); } catch (e) { out(`\n${(e as Error).message}\n`); r = { ok: false, note: (e as Error).message.slice(0, 300) }; }
    stages.push({ name, ms: Date.now() - t, status: r === "skipped" ? "skipped" : r.ok ? "passed" : "failed", note: r === "skipped" ? undefined : r.note });
    opts.onStage?.(stages);
    return r === "skipped" || r.ok;
  };
  const done = (status: Verification["status"]): Verification => ({ status, stages, problems, log, rev: project.rev });

  const valid = await stage("Check files", async () => {
    problems = [...(await validateStatic(files, project.runtime)), ...checkDependencies(files)];
    for (const p of problems) out(`${p.severity}: ${p.path}${p.line ? `:${p.line}` : ""} ${p.message}\n`);
    const errors = problems.filter((p) => p.severity === "error").length;
    return { ok: !errors, note: errors ? `${errors} problem${errors > 1 ? "s" : ""}` : undefined };
  });
  if (!valid) return done("FAILED");
  if (project.runtime === "STATIC") return done("PASSED");
  if (!(await dockerAvailable())) { out("\nThe sandbox is not available, so this application was not built or tested.\n"); return done("UNAVAILABLE"); }

  let cfg: SandboxConfig;
  try { cfg = readConfig(files); } catch (e) { problems.push({ path: "aib.json", message: (e as Error).message, severity: "error" }); out(`${(e as Error).message}\n`); return done("FAILED"); }

  const n = names(id), { limits } = await entitlement(project.ownerId);
  const c: Ctx = { id, memMb: limits.memoryMb, image: env.sandbox.images[project.runtime as "NODE"], vars: {}, log: out };
  let box = await db.sandbox.upsert({ where: { projectId: id }, create: { projectId: id, status: "STARTING" }, update: { status: "STARTING", error: null, lastUsedAt: new Date() } });
  const fail = async (error: string) => { await db.sandbox.update({ where: { projectId: id }, data: { status: "ERROR", error: error.slice(0, 2000) } }); return done("FAILED"); };

  try {
    if ((await docker(["image", "inspect", c.image])).code !== 0) await must(["pull", "-q", c.image], { timeoutMs: 300_000 });
    await syncFiles(c, files);
    if ((await docker(["network", "inspect", n.net])).code !== 0)
      await must(["network", "create", ...LABEL, "--internal", "-o", "com.docker.network.bridge.gateway_mode_ipv4=isolated", n.net]);

    const inst = INSTALL[project.runtime];
    const depHash = sha256([inst.file, inst.lock].map((f) => (f && files.get(f)?.toString()) ?? "").join("\0") + c.image);
    if (!(await stage("Install dependencies", async () => {
      if (!files.has(inst.file)) return "skipped";
      const seen = await runOnce({ ...c, log: () => {} }, "cat .aib-deps 2>/dev/null || true", { network: "none", timeoutMs: 15_000 });
      if (seen.output.trim() === depHash) return { ok: true, note: "Unchanged" };
      const proxy: Record<string, string> = env.sandbox.installProxy ? { HTTPS_PROXY: env.sandbox.installProxy, https_proxy: env.sandbox.installProxy } : {};
      const ca = env.sandbox.installCa ? ["-v", `${resolve(env.sandbox.installCa)}:/ca.crt:ro`, "-e", "NODE_EXTRA_CA_CERTS=/ca.crt", "-e", "PIP_CERT=/ca.crt", "-e", "SSL_CERT_FILE=/ca.crt"] : [];
      const r = await runOnce(c, inst.cmd(!!inst.lock && files.has(inst.lock)), { network: env.sandbox.installNetwork, timeoutMs: 240_000, vars: proxy, extra: ca });
      if (r.code !== 0) return { ok: false, note: `Exit code ${r.code}` };
      await runOnce({ ...c, log: () => {} }, `printf %s ${depHash} > .aib-deps`, { network: "none", timeoutMs: 15_000 });
      if (project.runtime !== "NODE") return { ok: true };
      const a = await runOnce({ ...c, log: () => {} }, "npm audit --json --omit=dev --cache /tmp/npm 2>/dev/null", { network: env.sandbox.installNetwork, timeoutMs: 60_000, vars: proxy, extra: ca });
      try {
        const v = JSON.parse(a.output.slice(a.output.indexOf("{"), a.output.lastIndexOf("}") + 1)).metadata.vulnerabilities as Record<string, number>;
        const serious = (v.high ?? 0) + (v.critical ?? 0);
        out(`Vulnerability scan: ${v.critical ?? 0} critical, ${v.high ?? 0} high, ${v.moderate ?? 0} moderate\n`);
        if (serious) problems.push({ path: "package.json", message: `${serious} dependencies have high or critical vulnerabilities`, severity: "warning" });
        return { ok: true, note: serious ? `${serious} serious vulnerabilities` : "No serious vulnerabilities" };
      } catch { out("The vulnerability scan could not run.\n"); return { ok: true, note: "Vulnerability scan unavailable" }; }
    }))) return fail("Dependencies could not be installed");

    if (cfg.build && !(await stage("Build", async () => {
      const r = await runOnce(c, cfg.build!, { network: "none", timeoutMs: 180_000, vars: { NODE_ENV: "production" } });
      return { ok: r.code === 0, note: r.timedOut ? "Time limit reached" : r.code ? `Exit code ${r.code}` : undefined };
    }))) return fail("The build failed");

    if (cfg.database) {
      if (!box.dbSecret) box = await db.sandbox.update({ where: { projectId: id }, data: { dbSecret: encrypt(token(24)) } });
      const secret = decrypt(box.dbSecret!);
      if (!(await stage("Start database", async () => { await startDb(c, secret); return { ok: true }; }))) return fail("The database could not start");
      c.vars.DATABASE_URL = `postgresql://app:${secret}@db:5432/app`;
    }
    if (cfg.test && opts.test !== false && !(await stage("Run tests", async () => {
      const vars: Record<string, string> = { NODE_ENV: "test", APP_SECRET: "test-only-secret-value-0123456789" };
      if (cfg.database) {
        // Tests get a throwaway database, never the one that holds the preview's data.
        const sql = async (q: string) => must(["exec", n.db, "psql", "-h", "127.0.0.1", "-U", "app", "-d", "app", "-c", q]);
        await sql("drop database if exists app_test with (force)"); await sql("create database app_test");
        vars.DATABASE_URL = vars.TEST_DATABASE_URL = c.vars.DATABASE_URL.replace(/\/app$/, "/app_test");
      }
      const r = await runOnce(c, cfg.test!, { network: n.net, timeoutMs: 180_000, vars });
      return { ok: r.code === 0, note: r.timedOut ? "Time limit reached" : r.code ? `Exit code ${r.code}` : undefined };
    }))) return fail("Tests failed");

    if (!(await stage("Start and health check", async () => {
      await docker(["rm", "-f", n.app, n.relay]);
      const migHash = sha256([...files].filter(([p]) => /migrations?\/.*\.sql$/.test(p)).map(([p, d]) => p + sha256(d)).sort().join());
      if (cfg.database) {
        const prev = await docker(["volume", "inspect", "-f", `{{index .Labels "mig"}}`, `aib-${id}-mig`]);
        if (prev.code === 0 && prev.output.trim() !== migHash) await backupDb(c);
        if (prev.output.trim() !== migHash) { await docker(["volume", "rm", "-f", `aib-${id}-mig`]); await must(["volume", "create", ...LABEL, "--label", `mig=${migHash}`, `aib-${id}-mig`]); }
      }
      const own = await projectEnv(id), hosts = allowedHosts((await db.projectIntegration.findMany({ where: { projectId: id } })).map((i) => i.type), own);
      const url = previewUrl(project.previewToken).replace(/\/$/, "");
      const vars: Record<string, string> = {
        APP_SECRET: sha256(`${id}:${env.encryptionKey}:app-secret`), ...own, ...c.vars,
        PORT: String(cfg.port), HOST: "0.0.0.0", APP_URL: url, NODE_ENV: "production",
        ...(hosts.length ? { HTTPS_PROXY: "http://relay:3128", https_proxy: "http://relay:3128", NODE_USE_ENV_PROXY: "1", NO_PROXY: "db,localhost,127.0.0.1" } : {}),
      };
      await must(["run", "-d", "--name", n.app, ...LABEL, ...untrusted(c.memMb), "--network", n.net, "--network-alias", "app", "-v", `${n.vol}:/app:nocopy`, ...envFlags(vars), "--entrypoint", "sh", c.image, "-c", `exec ${cfg.start}`], { env: vars });
      const dir = join(resolve(env.sandbox.socketDir), id);
      await mkdir(dir, { recursive: true }); await chmod(dir, 0o777);
      await must(["create", "--name", n.relay, ...LABEL, ...untrusted(96), "--network", n.net, "--network-alias", "relay", "-v", `${dir}:/sock`,
        "-e", `APP_PORT=${cfg.port}`, "-e", `ALLOW_HOSTS=${hosts.join(",")}`, env.sandbox.images.NODE, "node", "-e", RELAY]);
      if (hosts.length) await must(["network", "connect", "bridge", n.relay]);
      await must(["start", n.relay]);
      let code: number | null = null;
      for (let i = 0; i < 90; i++) {
        code = await health(socketPath(id), cfg.healthPath);
        if (code) break;
        if (i % 4 === 3 && (await docker(["inspect", "-f", "{{.State.Running}}", n.app])).output.trim() !== "true") break;
        await new Promise((r) => setTimeout(r, 500));
      }
      const appLog = (await docker(["logs", "--tail", "80", n.app])).output;
      out(`\n$ ${cfg.start}\n${appLog}`);
      if (!code) return { ok: false, note: "The app did not answer on its port" };
      return { ok: code < 500, note: `HTTP ${code} from ${cfg.healthPath}` };
    }))) return fail("The app did not start correctly");
    await db.sandbox.update({ where: { projectId: id }, data: { status: "RUNNING", rev: project.rev, error: null, lastUsedAt: new Date() } });
    return done("PASSED");
  } catch (e) {
    out(`\n${(e as Error).message}\n`);
    stages.push({ name: "Sandbox", status: "failed", ms: 0, note: (e as Error).message.slice(0, 200) });
    return fail((e as Error).message);
  }
}

export async function appLogs(id: string, tail = 200) {
  const r = await docker(["logs", "--tail", String(tail), "--timestamps", names(id).app]).catch(() => null);
  return r && r.code === 0 ? r.output : "The app is not running.";
}

/** Stops sandboxes nobody has opened recently. */
export async function reapIdle() {
  const idle = await db.sandbox.findMany({ where: { status: { in: ["RUNNING", "ERROR"] }, lastUsedAt: { lt: new Date(Date.now() - env.sandbox.idleMinutes * 60_000) } } });
  for (const s of idle) {
    if (await db.job.findFirst({ where: { projectId: s.projectId, status: { in: ["QUEUED", "RUNNING"] } } })) continue;
    await stop(s.projectId);
  }
}
