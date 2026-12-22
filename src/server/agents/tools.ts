import { z } from "zod";
import { db, type Project } from "@/lib/db";
import { isText } from "@/lib/paths";
import type { ToolCall, ToolDef, ToolResult } from "../ai/types";
import { listFiles, loadAll, readFile, writeFiles } from "../projects/files";
import { destructiveSql } from "../projects/validate";
import type { Verification } from "../sandbox/sandbox";
import type { ToolName } from "./roles";

export type ToolCtx = {
  project: Project; allowDestructive: boolean; label: string;
  verify: () => Promise<Verification>; logs: () => Promise<string>;
  emit: (type: string, data: object) => Promise<void>;
  /** Set when a blocked statement needs the user's confirmation. */
  blocked?: string;
};
const path = z.string().min(1).max(240).describe("Path relative to the project root");
const MAX_READ = 60_000;

const T = {
  list_files: { d: "List project files, optionally under a folder.", s: z.object({ folder: z.string().optional() }) },
  read_file: { d: "Read a text file with line numbers. Give start_line and end_line for part of a large file.", s: z.object({ path, start_line: z.number().int().min(1).optional(), end_line: z.number().int().min(1).optional() }) },
  search_files: { d: "Find text in all project files. Returns path:line: text. Case-insensitive, plain text.", s: z.object({ query: z.string().min(1).max(200), folder: z.string().optional() }) },
  write_file: { d: "Create a file, or replace all of its content.", s: z.object({ path, content: z.string() }) },
  edit_file: { d: "Replace an exact piece of text in a file. old_text must match exactly, without line numbers, and occur once unless replace_all is true.", s: z.object({ path, old_text: z.string().min(1), new_text: z.string(), replace_all: z.boolean().optional() }) },
  delete_file: { d: "Delete a file.", s: z.object({ path }) },
  run_checks: { d: "Check the project: file checks for a website; install, build, tests and start for an application. Returns real results. Takes up to a few minutes, so use it after a set of changes.", s: z.object({}) },
  read_logs: { d: "Read recent output of the running application.", s: z.object({}) },
  save_notes: { d: "Replace the project notes shared with every specialist now and in later requests: structure, decisions, conventions. Keep under 6000 characters.", s: z.object({ notes: z.string().max(8000) }) },
} satisfies Record<ToolName, { d: string; s: z.ZodType }>;

const schemaOf = (s: z.ZodType) => { const { $schema: _, ...j } = z.toJSONSchema(s) as Record<string, unknown>; return j; };
export const toolDefs = (names: ToolName[]): ToolDef[] => names.map((n) => ({ name: n, description: T[n].d, schema: schemaOf(T[n].s) }));

export function report(v: Verification) {
  const head = v.status === "PASSED" ? "All checks passed." : v.status === "UNAVAILABLE" ? "The sandbox is unavailable: file checks passed, but the application was NOT built, tested or started." : "Checks FAILED.";
  return `${head}\n${v.stages.map((s) => `- ${s.name}: ${s.status}${s.note ? ` (${s.note})` : ""}`).join("\n")}\n\n${v.log.slice(-9000)}`;
}

async function guardWrite(ctx: ToolCtx, p: string, content: string, exists: boolean) {
  if (!/\.sql$/i.test(p)) return;
  if (exists && /(^|\/)migrations?\//.test(p) && (await db.version.count({ where: { projectId: ctx.project.id, manifest: { path: [p], not: "" } } })) > 0)
    throw new Error("This migration may already have run, so it cannot be changed. Add a new migration file instead.");
  const bad = !ctx.allowDestructive && destructiveSql(content);
  if (bad) { ctx.blocked = bad; throw new Error(`This statement can remove stored data and needs the user's confirmation: "${bad}". Continue without it if possible; otherwise stop and explain. The user will be asked.`); }
}

const run: { [K in ToolName]: (i: z.infer<(typeof T)[K]["s"]>, c: ToolCtx) => Promise<string> } = {
  async list_files({ folder }, c) {
    const f = (await listFiles(c.project.id)).filter((x) => !folder || x.path.startsWith(folder.replace(/^\.?\//, "").replace(/\/?$/, "/")));
    return f.map((x) => `${x.path} (${x.size})`).join("\n") || "No files";
  },
  async read_file(i, c) {
    const f = await readFile(c.project.id, i.path);
    if (!f) throw new Error(`${i.path} does not exist`);
    if (!isText(f.path)) return `${f.path} is a binary file of ${f.data.length} bytes`;
    const lines = f.data.toString().split("\n"), from = i.start_line ?? 1;
    let out = "", n = from;
    for (; n <= Math.min(i.end_line ?? Infinity, lines.length); n++) {
      const l = `${n}\t${lines[n - 1]}\n`;
      if (out.length + l.length > MAX_READ) { out += out ? "" : l.slice(0, MAX_READ); break; }
      out += l;
    }
    return out + (n <= lines.length && n <= (i.end_line ?? Infinity) ? `[Stopped at line ${n - 1} of ${lines.length}. Read on with start_line.]` : "");
  },
  async search_files({ query, folder }, c) {
    const hits: string[] = [], q = query.toLowerCase();
    for (const [p, d] of await loadAll(c.project.id)) {
      if (!isText(p) || (folder && !p.startsWith(folder)) || p.endsWith("package-lock.json")) continue;
      d.toString().split("\n").forEach((l, i) => { if (hits.length < 80 && l.toLowerCase().includes(q)) hits.push(`${p}:${i + 1}: ${l.trim().slice(0, 200)}`); });
    }
    return hits.join("\n") + (hits.length === 80 ? "\n[First 80 matches]" : "") || "No matches";
  },
  async write_file({ path: p, content }, c) {
    const cur = await readFile(c.project.id, p);
    await guardWrite(c, p, content, !!cur);
    await writeFiles(c.project.id, [{ path: p, content, baseHash: cur?.hash ?? null }], "ai", c.label);
    await c.emit("file", { path: p, action: cur ? "Rewrote" : "Created" });
    return `${cur ? "Replaced" : "Created"} ${p}`;
  },
  async edit_file(i, c) {
    const cur = await readFile(c.project.id, i.path);
    if (!cur) throw new Error(`${i.path} does not exist`);
    const src = cur.data.toString(), n = src.split(i.old_text).length - 1;
    if (n === 0) throw new Error("old_text was not found. Read the file again and copy the text exactly.");
    if (n > 1 && !i.replace_all) throw new Error(`old_text occurs ${n} times. Include more surrounding text, or set replace_all.`);
    const next = i.replace_all ? src.split(i.old_text).join(i.new_text) : src.replace(i.old_text, () => i.new_text);
    await guardWrite(c, i.path, next, true);
    await writeFiles(c.project.id, [{ path: i.path, content: next, baseHash: cur.hash }], "ai", c.label);
    await c.emit("file", { path: i.path, action: "Edited" });
    return `Edited ${i.path}`;
  },
  async delete_file({ path: p }, c) {
    if (!(await readFile(c.project.id, p))) throw new Error(`${p} does not exist`);
    if (/(^|\/)migrations?\/.*\.sql$/i.test(p)) throw new Error("Migrations cannot be deleted");
    await writeFiles(c.project.id, [{ path: p, content: null }], "ai", c.label);
    await c.emit("file", { path: p, action: "Deleted" });
    return `Deleted ${p}`;
  },
  run_checks: async (_, c) => report(await c.verify()),
  read_logs: async (_, c) => (await c.logs()).slice(-12_000),
  async save_notes({ notes }, c) {
    await db.project.update({ where: { id: c.project.id }, data: { notes } });
    c.project.notes = notes;
    return "Notes saved";
  },
};

/** Validates input against the schema and the agent's permitted tools before anything runs. */
export async function execute(call: ToolCall, allowed: ToolName[], ctx: ToolCtx): Promise<ToolResult> {
  const err = (content: string): ToolResult => ({ id: call.id, content, isError: true });
  if (!allowed.includes(call.name as ToolName)) return err(`Unknown tool: ${call.name}`);
  const name = call.name as ToolName, parsed = T[name].s.safeParse(call.input);
  if (call.invalid || !parsed.success) return err(`Invalid input: ${call.invalid ? "not valid JSON" : z.prettifyError(parsed.error!)}`);
  try { return { id: call.id, content: await (run[name] as (i: unknown, c: ToolCtx) => Promise<string>)(parsed.data, ctx) }; }
  catch (e) { return err((e as Error).message); }
}
