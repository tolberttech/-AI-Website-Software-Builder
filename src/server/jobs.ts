import { db, type Job, type Tx } from "@/lib/db";

export type JobType = "run" | "build" | "stop" | "deploy" | "destroy";

export async function enqueue(type: JobType, payload: object, opts: { projectId?: string; priority?: number } = {}, tx: Tx = db) {
  return tx.job.create({ data: { type, payload, projectId: opts.projectId, priority: opts.priority ?? 0 } });
}

/** Claims the next job. Jobs of one project never run at the same time. */
export async function claim(): Promise<Job | null> {
  return db.$transaction(async (tx) => {
    // Serialises claims, so two workers cannot start jobs of the same project together.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(4242)`;
    const rows = await tx.$queryRaw<{ id: bigint }[]>`
      SELECT id FROM "Job" j WHERE status = 'QUEUED' AND "runAt" <= now()
        AND NOT EXISTS (SELECT 1 FROM "Job" r WHERE r.status = 'RUNNING' AND r."projectId" = j."projectId")
      ORDER BY priority DESC, id LIMIT 1`;
    if (!rows[0]) return null;
    return tx.job.update({ where: { id: rows[0].id }, data: { status: "RUNNING", lockedAt: new Date(), attempts: { increment: 1 } } });
  });
}

export const heartbeat = (id: bigint) => db.job.updateMany({ where: { id, status: "RUNNING" }, data: { lockedAt: new Date() } });
export const finish = (id: bigint, error?: string) =>
  db.job.update({ where: { id }, data: { status: error ? "FAILED" : "DONE", error: error?.slice(0, 4000) } });

/** Jobs whose worker died: AI runs, builds and deployments are failed rather than silently repeated. */
export async function reapStale(staleSeconds = 90) {
  const rows = await db.$queryRaw<{ id: bigint; type: string; payload: Record<string, string> }[]>`
    UPDATE "Job" SET status = 'FAILED', error = 'The worker stopped before this finished'
    WHERE status = 'RUNNING' AND "lockedAt" < now() - make_interval(secs => ${staleSeconds}) RETURNING id, type, payload`;
  const error = "The build service restarted before this finished. Please try again.";
  for (const r of rows) {
    if (r.type === "run") await db.run.updateMany({ where: { id: r.payload.runId, status: { in: ["QUEUED", "RUNNING"] } }, data: { status: "FAILED", error, finishedAt: new Date() } });
    if (r.type === "run") await db.build.updateMany({ where: { runId: r.payload.runId, status: "RUNNING" }, data: { status: "FAILED", log: error } });
    if (r.type === "build") await db.build.updateMany({ where: { id: r.payload.buildId, status: { in: ["QUEUED", "RUNNING"] } }, data: { status: "FAILED", log: error } });
    if (r.type === "deploy") await db.deployment.updateMany({ where: { id: r.payload.deploymentId, status: { in: ["QUEUED", "RUNNING"] } }, data: { status: "FAILED", error, finishedAt: new Date() } });
  }
  return rows.length;
}
