import { z } from "zod";
import { db, type Project, type Run } from "@/lib/db";
import { complete, openSession, type Tier } from "../ai/router";
import type { Msg } from "../ai/types";
import { entitlement } from "../billing/plans";
import { ApiError } from "../errors";
import { reportError } from "../log";
import { listFiles, snapshot } from "../projects/files";
import { appLogs, verify, type Verification } from "../sandbox/sandbox";
import { agentPrompt, managerPrompt, PLAN_TOOL, projectContext } from "./prompts";
import { AGENTS, TEAM, type AgentId } from "./roles";
import { execute, report, toolDefs, type ToolCtx } from "./tools";

export const Plan = z.object({
  mode: z.enum(["answer", "clarify", "work"]),
  complexity: z.enum(["simple", "medium", "complex"]).default("simple"),
  message: z.string().max(4000),
  questions: z.array(z.string().max(300)).max(5).default([]),
  tasks: z.array(z.object({ agent: z.enum(TEAM as [AgentId, ...AgentId[]]), title: z.string().max(120), instructions: z.string().max(8000) })).max(20).default([]),
});
export type Plan = z.infer<typeof Plan>;
const CAP = { simple: 2, medium: 5, complex: 9 };

/** Rules the model cannot override: team size by complexity, no app specialists on static sites, security review for complex apps. */
export function enforcePlan(plan: Plan, runtime: string): Plan {
  if (plan.mode === "clarify" && !plan.questions.length) return { ...plan, mode: "answer" };
  if (plan.mode !== "work") return { ...plan, tasks: [] };
  let tasks = plan.tasks.filter((t) => t.agent !== "manager").map((t) => (runtime === "STATIC" && AGENTS[t.agent].appOnly ? { ...t, agent: "frontend" as AgentId } : t));
  const review = runtime !== "STATIC" && plan.complexity === "complex";
  const security = tasks.find((t) => t.agent === "security") ?? { agent: "security" as AgentId, title: "Security review", instructions: "Review the application's authentication, permissions, input handling and secrets, and fix any problems." };
  if (review) tasks = tasks.filter((t) => t !== security);
  tasks = tasks.slice(0, CAP[plan.complexity] - (review ? 1 : 0));
  if (review) tasks.push(security);
  if (!tasks.length) tasks = [{ agent: "frontend", title: "Make the requested change", instructions: plan.message }];
  return { ...plan, tasks };
}

class Cancelled extends Error {}

class Runner {
  credits = 0;
  abort = new AbortController();
  private buffer = ""; private flushing: Promise<unknown> = Promise.resolve();
  constructor(private run: Run, public project: Project) {}

  emit = async (type: string, data: object) => { await this.flushText(); await db.runEvent.create({ data: { runId: this.run.id, projectId: this.project.id, type, data } }); };
  private flushText() {
    const text = this.buffer; this.buffer = "";
    if (text) this.flushing = this.flushing.then(() => db.runEvent.create({ data: { runId: this.run.id, projectId: this.project.id, type: "text", data: { text } } }));
    return this.flushing;
  }
  private onText = (d: string) => { this.buffer += d; if (this.buffer.length > 240) void this.flushText(); };

  async check() {
    const r = await db.run.findUnique({ where: { id: this.run.id }, select: { cancelRequested: true, user: { select: { suspendedAt: true } } } });
    if (!r || r.cancelRequested || r.user.suspendedAt) { this.abort.abort(); throw new Cancelled(); }
  }

  async context() {
    const [files, env, ints] = await Promise.all([listFiles(this.project.id), db.envVar.findMany({ where: { projectId: this.project.id }, select: { key: true } }), db.projectIntegration.findMany({ where: { projectId: this.project.id } })]);
    return projectContext(this.project, files, { env: env.map((e) => e.key), integrations: ints.map((i) => i.type) });
  }

  private call(s: Awaited<ReturnType<typeof openSession>>, agent: AgentId, system: string, messages: Msg[], tools: ReturnType<typeof toolDefs>, effort: "low" | "medium" | "high", stream = true) {
    return complete(s, { userId: this.project.ownerId, projectId: this.project.id, runId: this.run.id, agent, system, messages, tools, effort, signal: this.abort.signal, onText: stream ? this.onText : undefined })
      .then((r) => { this.credits += r.credits; return r; });
  }

  async plan(): Promise<Plan> {
    const recent = (await db.chatMessage.findMany({ where: { projectId: this.project.id, runId: { not: this.run.id } }, orderBy: { createdAt: "desc" }, take: 8 })).reverse();
    const { $schema: _, ...schema } = z.toJSONSchema(Plan, { io: "input" }) as Record<string, unknown>;
    const messages: Msg[] = [{ role: "user", text: `${await this.context()}\n\n<recent_conversation>\n${recent.map((m) => `${m.role}: ${m.content.slice(0, 1200)}`).join("\n")}\n</recent_conversation>\n\n${this.request()}` }];
    const s = await openSession(AGENTS.manager.tier);
    for (let i = 0; i < 3; i++) {
      await this.check();
      const r = await this.call(s, "manager", managerPrompt(), messages, [{ name: PLAN_TOOL, description: "Submit the plan for this request.", schema }], "medium", false);
      if (r.stop === "refusal") return Plan.parse({ mode: "answer", message: "I can't help with that request. If you think this is a mistake, try describing what you want to build differently." });
      const c = r.calls.find((x) => x.name === PLAN_TOOL), parsed = c && !c.invalid ? Plan.safeParse(c.input) : null;
      if (parsed?.success) return enforcePlan(parsed.data, this.project.runtime);
      messages.push({ role: "assistant", text: r.text, calls: r.calls, native: { provider: r.provider, message: r.native } });
      const msg = c ? `The plan was not valid: ${parsed ? z.prettifyError(parsed.error!) : "not valid JSON"}. Call ${PLAN_TOOL} again.` : `Call ${PLAN_TOOL}.`;
      messages.push(r.calls.length ? { role: "tool", results: r.calls.map((x) => ({ id: x.id, content: msg, isError: true })) } : { role: "user", text: msg });
    }
    throw new ApiError(502, "The request could not be planned. Please try rephrasing it.");
  }

  request() {
    const sel = this.run.selection as { path?: string; html?: string } | null;
    return `<request>\n${this.run.prompt}\n</request>${sel?.html ? `\n<selected_element page=${JSON.stringify(sel.path ?? "")}>\n${sel.html}\n</selected_element>\nThe user pointed at this element in the preview.` : ""}`;
  }

  lastCheck?: Verification;
  toolCtx(label: string): ToolCtx {
    return {
      project: this.project, allowDestructive: this.run.allowDestructive, label, emit: this.emit, logs: () => appLogs(this.project.id),
      verify: () => this.verify(),
    };
  }
  async verify() {
    await this.check();
    const { limits } = await entitlement(this.project.ownerId);
    if (this.project.runtime !== "STATIC" && !limits.apps) throw new ApiError(402, "Full-stack applications are not included in this plan.", "upgrade");
    const b = await db.build.create({ data: { projectId: this.project.id, runId: this.run.id, userId: this.run.userId, status: "RUNNING" } }), t = Date.now();
    const v = await verify(this.project.id, { onStage: (s) => { void this.emit("check", s.at(-1)!); } });
    await db.build.update({ where: { id: b.id }, data: { status: v.status, stages: v.stages, log: v.log, rev: v.rev, durationMs: Date.now() - t } });
    return (this.lastCheck = v);
  }

  async agent(id: AgentId, task: string, opts: { tier?: Tier; effort?: "low" | "medium" | "high" } = {}) {
    const a = AGENTS[id], s = await openSession(opts.tier ?? a.tier), ctx = this.toolCtx(this.run.prompt);
    const messages: Msg[] = [{ role: "user", text: `${await this.context()}\n\n${task}` }];
    const system = agentPrompt(id, this.project, this.run.allowDestructive), defs = toolDefs(a.tools);
    for (let i = 0; i < 60; i++) {
      await this.check();
      const r = await this.call(s, id, system, messages, defs, opts.effort ?? "medium");
      await this.flushText();
      if (r.stop === "refusal") throw new ApiError(422, "The AI declined part of this request.");
      messages.push({ role: "assistant", text: r.text, calls: r.calls, native: { provider: r.provider, message: r.native } });
      if (r.stop === "end") return { summary: r.text.trim(), blocked: ctx.blocked };
      if (r.stop === "length") { messages.push({ role: "user", text: "Your reply was cut off at the length limit, and any tool call in it did not run. Continue in smaller steps." }); continue; }
      const results = [];
      for (const c of r.calls) { await this.check(); results.push(await execute(c, a.tools, ctx)); }
      messages.push({ role: "tool", results });
    }
    throw new ApiError(422, `${a.name} did not finish within the step limit. The work so far is saved; ask to continue.`);
  }

  async go() {
    const run = this.run, projectId = this.project.id;
    const say = (content: string) => db.chatMessage.create({ data: { projectId, runId: run.id, role: "assistant", content } });
    const end = (status: "SUCCEEDED" | "FAILED" | "CANCELLED" | "WAITING", extra: object = {}) =>
      db.run.update({ where: { id: run.id }, data: { status, credits: this.credits, finishedAt: status === "WAITING" ? null : new Date(), ...extra } });

    await this.emit("status", { text: "Planning" });
    const plan = await this.plan();
    await db.run.update({ where: { id: run.id }, data: { plan } });
    if (plan.mode === "answer") { await say(plan.message); await end("SUCCEEDED"); return; }
    if (plan.mode === "clarify") {
      await say(`${plan.message}\n\n${plan.questions.map((q, i) => `${i + 1}. ${q}`).join("\n")}`);
      // Finished rather than waiting: the user's answer starts a new run that sees this conversation.
      await end("SUCCEEDED"); return;
    }
    const tasks = await Promise.all(plan.tasks.map((t, order) => db.runTask.create({ data: { runId: run.id, order, ...t } })));
    await this.emit("plan", { message: plan.message, complexity: plan.complexity, tasks: tasks.map((t) => ({ id: t.id, agent: t.agent, title: t.title })) });
    if ((await listFiles(projectId)).length) await snapshot(projectId, `Before: ${run.prompt.slice(0, 80)}`, run.userId);

    const done: string[] = [];
    let blocked: string | undefined;
    for (const t of tasks) {
      await db.runTask.update({ where: { id: t.id }, data: { status: "RUNNING" } });
      await this.emit("task", { id: t.id, agent: t.agent, title: t.title, status: "RUNNING" });
      const text = `${this.request()}\n${done.length ? `\n<finished_tasks>\n${done.join("\n")}\n</finished_tasks>\n` : ""}\n<your_task title=${JSON.stringify(t.title)}>\n${t.instructions}\n</your_task>`;
      try {
        const r = await this.agent(t.agent as AgentId, text, { effort: plan.complexity === "simple" ? "low" : "medium" });
        blocked ??= r.blocked;
        done.push(`${AGENTS[t.agent as AgentId].name} - ${t.title}: ${r.summary.slice(0, 1200)}`);
        await db.runTask.update({ where: { id: t.id }, data: { status: "DONE", summary: r.summary } });
        await this.emit("task", { id: t.id, agent: t.agent, title: t.title, status: "DONE" });
      } catch (e) {
        await db.runTask.update({ where: { id: t.id }, data: { status: "FAILED" } });
        await this.emit("task", { id: t.id, agent: t.agent, title: t.title, status: "FAILED" });
        throw e;
      }
    }

    await this.emit("status", { text: "Checking the result" });
    let v = await this.verify();
    for (let attempt = 1; v.status === "FAILED" && attempt <= 3; attempt++) {
      await this.emit("status", { text: `Fixing problems (attempt ${attempt} of 3)` });
      const r = await this.agent("qa", `${this.request()}\n\nThe work is written, but the checks failed. Find the root cause and fix it.\n\n<check_results>\n${report(v)}\n</check_results>`, { tier: attempt > 1 ? "POWERFUL" : "BALANCED", effort: attempt > 1 ? "high" : "medium" });
      blocked ??= r.blocked;
      v = await this.verify();
    }
    await snapshot(projectId, run.prompt.slice(0, 100), run.userId);
    const warnings = v.problems.filter((p) => p.severity === "warning").length;
    const verification = { status: v.status, stages: v.stages, problems: v.problems.slice(0, 50) };
    const summary = tasks.length === 1 ? done[0].split(": ").slice(1).join(": ") : done.map((d) => `- **${d.split(": ")[0]}**: ${d.split(": ").slice(1).join(": ")}`).join("\n");
    const outcome = v.status === "PASSED" ? `All checks passed${warnings ? `, with ${warnings} warning${warnings > 1 ? "s" : ""}` : ""}.`
      : v.status === "UNAVAILABLE" ? "**Not tested:** the sandbox is unavailable, so the application has not been built or run."
      : `**The checks still fail** at "${v.stages.find((s) => s.status === "failed")?.name}" after 3 repair attempts. Your files are saved. You can ask me to try again, or restore the earlier version from History.`;
    await say(`${summary}\n\n${outcome}`);
    if (blocked) {
      await say(`Part of this request would remove stored data, so I left it out:\n\n\`${blocked}\`\n\nDo you want me to go ahead with it?`);
      await end("WAITING", { verification, question: { kind: "destructive", statement: blocked } });
      return;
    }
    await end(v.status === "FAILED" ? "FAILED" : "SUCCEEDED", { verification, error: v.status === "FAILED" ? "The checks did not pass" : null });
  }

  async fail(e: unknown) {
    const cancelled = e instanceof Cancelled || this.abort.signal.aborted;
    const message = cancelled ? "Stopped. Changes made before you stopped are saved." : e instanceof ApiError ? e.message : "Something went wrong on our side. Your files are saved; please try again.";
    if (!cancelled && !(e instanceof ApiError)) await reportError("run", e, this.project.id);
    await this.flushText();
    await db.runTask.updateMany({ where: { runId: this.run.id, status: { in: ["PENDING", "RUNNING"] } }, data: { status: "SKIPPED" } });
    await db.build.updateMany({ where: { runId: this.run.id, status: "RUNNING" }, data: { status: "FAILED", log: message } });
    await db.chatMessage.create({ data: { projectId: this.project.id, runId: this.run.id, role: "assistant", content: message } });
    await db.run.update({ where: { id: this.run.id }, data: { status: cancelled ? "CANCELLED" : "FAILED", error: message, credits: this.credits, finishedAt: new Date() } });
  }
}

export async function executeRun(runId: string) {
  const run = await db.run.findUniqueOrThrow({ where: { id: runId }, include: { project: true } });
  if (run.status !== "QUEUED") return;
  await db.run.update({ where: { id: runId }, data: { status: "RUNNING", startedAt: new Date() } });
  const r = new Runner(run, run.project);
  // Cancelling also interrupts a model call that is in progress.
  const poll = setInterval(() => { r.check().catch(() => {}); }, 2000);
  try { await r.go(); } catch (e) { await r.fail(e); } finally { clearInterval(poll); await r.emit("done", {}); }
}
