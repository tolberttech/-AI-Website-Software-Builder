import { db } from "@/lib/db";

export async function audit(actorId: string | null, action: string, target?: string, detail: object = {}, ip?: string) {
  await db.auditLog.create({ data: { actorId, action, target, detail, ip } });
}
export async function reportError(source: string, e: unknown, projectId?: string) {
  const err = e instanceof Error ? e : new Error(String(e));
  console.error(`[${source}]`, err);
  await db.errorEvent.create({ data: { source, message: err.message.slice(0, 1000), detail: err.stack?.slice(0, 8000), projectId } }).catch(() => {});
}
