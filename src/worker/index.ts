import { env } from "@/lib/env";
import { db } from "@/lib/db";
import { executeRun } from "@/server/agents/orchestrator";
import { executeDeployment } from "@/server/deploy";
import { claim, finish, heartbeat, reapStale, type JobType } from "@/server/jobs";
import { reportError } from "@/server/log";
import { destroy, dockerAvailable, reapIdle, stop, verify } from "@/server/sandbox/sandbox";

const handlers: Record<JobType, (p: Record<string, string>) => Promise<void>> = {
  run: (p) => executeRun(p.runId),
  deploy: (p) => executeDeployment(p.deploymentId),
  stop: (p) => stop(p.projectId),
  destroy: (p) => destroy(p.projectId),
  async build(p) {
    const b = await db.build.findUnique({ where: { id: p.buildId } });
    if (b?.status !== "QUEUED") return;
    await db.build.update({ where: { id: b.id }, data: { status: "RUNNING" } });
    const t = Date.now();
    try {
      const v = await verify(b.projectId, { onStage: (stages) => { void db.build.update({ where: { id: b.id }, data: { stages } }).catch(() => {}); } });
      await db.build.update({ where: { id: b.id }, data: { status: v.status, stages: v.stages, log: v.log, rev: v.rev, durationMs: Date.now() - t } });
    } catch (e) {
      await db.build.update({ where: { id: b.id }, data: { status: "FAILED", log: (e as Error).message, durationMs: Date.now() - t } });
      throw e;
    }
  },
};

let stopping = false, active = 0;
async function loop() {
  while (!stopping) {
    const job = await claim().catch((e) => { console.error("claim failed", e.message); return null; });
    if (!job) { await new Promise((r) => setTimeout(r, 700)); continue; }
    active++;
    const beat = setInterval(() => { heartbeat(job.id).catch(() => {}); }, 15_000);
    try { await handlers[job.type as JobType](job.payload as Record<string, string>); await finish(job.id); }
    catch (e) { await reportError(`worker:${job.type}`, e, job.projectId ?? undefined); await finish(job.id, (e as Error).message).catch(() => {}); }
    finally { clearInterval(beat); active--; }
  }
}

async function housekeeping() {
  await reapStale();
  if (await dockerAvailable()) await reapIdle();
  await db.setting.upsert({ where: { key: "workerHeartbeat" }, create: { key: "workerHeartbeat", value: { at: Date.now(), docker: await dockerAvailable() } }, update: { value: { at: Date.now(), docker: await dockerAvailable() } } });
  const old = new Date(Date.now() - 30 * 86400_000);
  await Promise.all([db.rateLimit.deleteMany({ where: { expiresAt: { lt: new Date() } } }), db.session.deleteMany({ where: { expiresAt: { lt: new Date() } } }), db.runEvent.deleteMany({ where: { createdAt: { lt: old } } }), db.job.deleteMany({ where: { createdAt: { lt: old }, status: { in: ["DONE", "FAILED"] } } })]);
}

console.log(`Worker started: ${env.workerConcurrency} slots, sandbox ${(await dockerAvailable()) ? "ready" : "UNAVAILABLE"}`);
const tick = () => housekeeping().catch((e) => console.error("housekeeping failed", e.message));
await tick();
setInterval(tick, 30_000);
for (let i = 0; i < env.workerConcurrency; i++) void loop();
for (const s of ["SIGTERM", "SIGINT"] as const) process.on(s, () => {
  stopping = true;
  const t0 = Date.now();
  setInterval(() => { if (!active || Date.now() - t0 > 25_000) process.exit(0); }, 200);
});
