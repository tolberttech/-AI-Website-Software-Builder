import { db, type Tx } from "@/lib/db";
import { sha256 } from "@/lib/crypto";
import { cleanPath, MAX_FILE, MAX_FILES } from "@/lib/paths";
import { ApiError } from "../errors";

export type Change = { path: string; before: string | null; after: string | null };
export type Manifest = Record<string, string>;
/** `content: null` deletes. `baseHash` makes the write conditional (null = must not exist). */
export type Write = { path: string; content: string | Uint8Array | null; baseHash?: string | null };

const buf = (c: string | Uint8Array) => (typeof c === "string" ? Buffer.from(c, "utf8") : Buffer.from(c));
const lock = (tx: Tx, projectId: string) => tx.$executeRaw`SELECT 1 FROM "Project" WHERE id = ${projectId} FOR UPDATE`;

async function putBlob(tx: Tx, data: Buffer) {
  const hash = sha256(data);
  await tx.blob.createMany({ data: [{ hash, data: new Uint8Array(data), size: data.length }], skipDuplicates: true });
  return hash;
}

async function apply(tx: Tx, projectId: string, changes: { path: string; hash: string | null; size: number }[]) {
  for (const c of changes) {
    if (c.hash === null) await tx.projectFile.deleteMany({ where: { projectId, path: c.path } });
    else await tx.projectFile.upsert({ where: { projectId_path: { projectId, path: c.path } }, create: { projectId, path: c.path, hash: c.hash, size: c.size }, update: { hash: c.hash, size: c.size } });
  }
  return tx.project.update({ where: { id: projectId }, data: { rev: { increment: 1 } }, select: { rev: true } });
}

/** The single write path for project files. Records an undoable change set. */
export async function writeFiles(projectId: string, writes: Write[], source: "ai" | "code" | "visual" | "import" | "restore", label: string) {
  const clean = writes.map((w) => ({ ...w, path: cleanPath(w.path) }));
  return db.$transaction(async (tx) => {
    await lock(tx, projectId);
    const current = new Map((await tx.projectFile.findMany({ where: { projectId } })).map((f) => [f.path, f]));
    const changes: Change[] = [], next: { path: string; hash: string | null; size: number }[] = [];
    for (const w of clean) {
      const before = current.get(w.path)?.hash ?? null;
      if (w.baseHash !== undefined && w.baseHash !== before) throw new ApiError(409, `${w.path} was changed by someone else. Reload it and try again.`, "conflict");
      let after: string | null = null, size = 0;
      if (w.content !== null) {
        const data = buf(w.content);
        if (data.length > MAX_FILE) throw new ApiError(413, `${w.path} is larger than 5 MB`);
        size = data.length;
        after = await putBlob(tx, data);
      }
      if (after === before) continue;
      changes.push({ path: w.path, before, after });
      next.push({ path: w.path, hash: after, size });
      if (after) current.set(w.path, { ...(current.get(w.path) ?? { projectId, path: w.path, updatedAt: new Date() }), hash: after, size });
      else current.delete(w.path);
    }
    if (current.size > MAX_FILES) throw new ApiError(413, `A project can have at most ${MAX_FILES} files`);
    if (!changes.length) return { changes, rev: null };
    await tx.changeSet.deleteMany({ where: { projectId, undone: true } });
    await tx.changeSet.create({ data: { projectId, source, label: label.slice(0, 200), changes } });
    const { rev } = await apply(tx, projectId, next);
    return { changes, rev };
  }, { timeout: 60_000 });
}

export async function step(projectId: string, direction: "undo" | "redo") {
  return db.$transaction(async (tx) => {
    await lock(tx, projectId);
    const cs = await tx.changeSet.findFirst({ where: { projectId, undone: direction === "redo" }, orderBy: { id: direction === "undo" ? "desc" : "asc" } });
    if (!cs) return null;
    const changes = cs.changes as Change[];
    const target = changes.map((c) => ({ path: c.path, hash: direction === "undo" ? c.before : c.after }));
    const sizes = new Map((await tx.blob.findMany({ where: { hash: { in: target.flatMap((t) => t.hash ?? []) } }, select: { hash: true, size: true } })).map((b) => [b.hash, b.size]));
    await apply(tx, projectId, target.map((t) => ({ ...t, size: t.hash ? sizes.get(t.hash)! : 0 })));
    await tx.changeSet.update({ where: { id: cs.id }, data: { undone: direction === "undo" } });
    return { label: cs.label, paths: changes.map((c) => c.path) };
  });
}

export const listFiles = (projectId: string) => db.projectFile.findMany({ where: { projectId }, orderBy: { path: "asc" }, select: { path: true, hash: true, size: true } });

export async function readFile(projectId: string, path: string) {
  const f = await db.projectFile.findUnique({ where: { projectId_path: { projectId, path: cleanPath(path) } } });
  if (!f) return null;
  const b = await db.blob.findUniqueOrThrow({ where: { hash: f.hash } });
  return { path: f.path, hash: f.hash, data: Buffer.from(b.data) };
}

export async function loadManifest(m: Manifest): Promise<Map<string, Buffer>> {
  const blobs = new Map<string, Buffer>();
  const hashes = [...new Set(Object.values(m))];
  for (let i = 0; i < hashes.length; i += 100)
    for (const b of await db.blob.findMany({ where: { hash: { in: hashes.slice(i, i + 100) } } })) blobs.set(b.hash, Buffer.from(b.data));
  return new Map(Object.entries(m).map(([p, h]) => [p, blobs.get(h)!]));
}
export async function currentManifest(projectId: string, tx: Tx = db): Promise<Manifest> {
  return Object.fromEntries((await tx.projectFile.findMany({ where: { projectId } })).map((f) => [f.path, f.hash]));
}
export const loadAll = async (projectId: string) => loadManifest(await currentManifest(projectId));

export async function snapshot(projectId: string, label: string, createdBy?: string) {
  return db.$transaction(async (tx) => {
    await lock(tx, projectId);
    const manifest = await currentManifest(projectId, tx);
    const last = await tx.version.findFirst({ where: { projectId }, orderBy: { number: "desc" } });
    const same = last && JSON.stringify(Object.entries(last.manifest as Manifest).sort()) === JSON.stringify(Object.entries(manifest).sort());
    if (same) return last;
    return tx.version.create({ data: { projectId, number: (last?.number ?? 0) + 1, label: label.slice(0, 120), manifest, createdBy } });
  });
}

export async function restoreVersion(projectId: string, versionId: string, userId: string) {
  const v = await db.version.findFirst({ where: { id: versionId, projectId } });
  if (!v) throw new ApiError(404, "Version not found");
  await snapshot(projectId, `Before restoring version ${v.number}`, userId);
  const target = await loadManifest(v.manifest as Manifest), now = await currentManifest(projectId);
  const writes: Write[] = [...target].map(([path, content]) => ({ path, content }));
  for (const path of Object.keys(now)) if (!target.has(path)) writes.push({ path, content: null });
  await writeFiles(projectId, writes, "restore", `Restore version ${v.number}`);
  return snapshot(projectId, `Restored version ${v.number}`, userId);
}
