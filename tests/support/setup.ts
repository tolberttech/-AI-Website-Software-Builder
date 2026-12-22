import "dotenv/config";
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, openSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { KEYS, startMock } from "./mock";
import { DB, GATEWAY, MOCK, WEB } from "./ports";

/** Starts the built platform on test ports with its own database. Needs PostgreSQL, Docker and `npm run build`. */
export default async function setup() {
  if (!existsSync(".next/standalone/server.js")) throw new Error("Run `npm run build` first: the end-to-end tests use the production build.");
  const mock = `http://127.0.0.1:${MOCK}`, logs = join(process.cwd(), "test-results");
  mkdirSync(logs, { recursive: true });
  const env = {
    ...process.env, DATABASE_URL: DB, APP_URL: `http://localhost:${WEB}`, PORT: String(WEB), HOSTNAME: "127.0.0.1", NODE_ENV: "production" as const, APP_ENCRYPTION_KEY: Buffer.alloc(32, 9).toString("base64"),
    GATEWAY_PORT: String(GATEWAY), PREVIEW_DOMAIN: `preview.localhost:${GATEWAY}`, SITES_DOMAIN: `sites.localhost:${GATEWAY}`, PUBLIC_SCHEME: "http", TRUST_PROXY: "0", SMTP_URL: "", ADMIN_EMAIL: "admin@example.com",
    SANDBOX_SOCKET_DIR: join(process.env.SANDBOX_SOCKET_DIR ?? tmpdir(), "t"), WORKER_CONCURRENCY: "4",
    ANTHROPIC_API_KEY: "mock-key", AIB_ANTHROPIC_BASE_URL: `${mock}/anthropic`, OPENAI_API_KEY: "mock-key", OPENAI_BASE_URL: `${mock}/openai`, GEMINI_API_KEY: "", COMPATIBLE_API_KEY: "",
    PAYSTACK_SECRET_KEY: KEYS.paystack, PAYSTACK_BASE_URL: `${mock}/paystack`, FLUTTERWAVE_SECRET_KEY: KEYS.flutterwave, FLUTTERWAVE_WEBHOOK_HASH: KEYS.flwHash, FLUTTERWAVE_BASE_URL: `${mock}/flw`, STRIPE_SECRET_KEY: KEYS.stripe, STRIPE_WEBHOOK_SECRET: KEYS.stripeHook,
    NETLIFY_API: `${mock}/netlify`, VERCEL_API: `${mock}/vercel`, GITHUB_API: `${mock}/github`, NO_PROXY: "127.0.0.1,localhost", no_proxy: "127.0.0.1,localhost",
  };
  const run = (...a: string[]) => execFileSync("npx", a, { env, stdio: "pipe" });
  const { Client } = await import("pg").then((m) => m.default), c = new Client({ connectionString: DB });
  await c.connect(); await c.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public"); await c.end();
  run("prisma", "migrate", "deploy"); run("tsx", "prisma/seed.ts");
  cpSync(".next/static", ".next/standalone/.next/static", { recursive: true });
  if (existsSync("public")) cpSync("public", ".next/standalone/public", { recursive: true });

  const stopMock = await startMock(MOCK), kids: ChildProcess[] = [];
  const start = (name: string, cmd: string, args: string[]) => { const out = openSync(join(logs, `${name}.log`), "w"); kids.push(spawn(cmd, args, { env, stdio: ["ignore", out, out] })); };
  start("web", "node", [".next/standalone/server.js"]);
  start("worker", "node", ["--import", "tsx", "src/worker/index.ts"]);
  start("gateway", "node", ["--import", "tsx", "src/gateway/index.ts"]);
  const up = async (url: string) => { for (let i = 0; i < 120; i++) { if ((await fetch(url).catch(() => null))?.ok) return; await new Promise((r) => setTimeout(r, 250)); } throw new Error(`${url} did not start. See test-results/`); };
  try { await Promise.all([up(`http://127.0.0.1:${WEB}/api/config`), up(`http://127.0.0.1:${GATEWAY}/__gateway/health`)]); } catch (e) { kids.forEach((k) => k.kill()); await stopMock(); throw e; }
  return async () => {
    await Promise.all(kids.map((k) => new Promise((ok) => { k.once("exit", ok); k.kill("SIGTERM"); setTimeout(() => k.kill("SIGKILL"), 8000).unref(); })));
    await stopMock();
  };
}
