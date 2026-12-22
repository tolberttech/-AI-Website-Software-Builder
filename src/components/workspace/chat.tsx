"use client";
import { Check, Circle, CircleAlert, LoaderCircle, MousePointerClick, SendHorizontal, Square, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import Markdown from "react-markdown";
import { Button } from "@/components/ui/button";
import { api, attempt, num, showError } from "@/lib/client";
import type { Element } from "./preview";
import type { RunInfo, Stage, Task, Workspace } from "./use-project";

export const AGENT: Record<string, string> = { architect: "System Architect", designer: "UI/UX Designer", frontend: "Frontend Developer", backend: "Backend Developer", database: "Database Engineer", ai: "AI Engineer", qa: "QA Engineer", security: "Security Engineer", devops: "DevOps Engineer" };
const Icon = ({ s }: { s: string }) => s === "DONE" || s === "passed" ? <Check className="size-4 text-primary" aria-label="Done" /> : s === "RUNNING" ? <LoaderCircle className="size-4 animate-spin text-primary" aria-label="In progress" /> : s === "FAILED" || s === "failed" ? <X className="size-4 text-destructive" aria-label="Failed" /> : <Circle className="size-4 text-input" aria-label="Not started" />;
const Tasks = ({ tasks }: { tasks: Task[] }) => <ul className="grid gap-1.5">{tasks.map((t) => <li key={t.id} className="flex items-start gap-2 text-sm"><span className="mt-0.5"><Icon s={t.status} /></span><span>{t.title}<span className="block text-xs text-muted-foreground">{AGENT[t.agent] ?? t.agent}</span></span></li>)}</ul>;
export const Stages = ({ stages }: { stages: Stage[] }) => <ul className="grid gap-1">{stages.map((s, i) => <li key={i} className="flex items-center gap-2 text-sm"><Icon s={s.status} /><span>{s.name}</span><span className="text-xs text-muted-foreground">{s.status === "skipped" ? "Not needed" : s.note ?? ""}</span></li>)}</ul>;

function Result({ run }: { run: RunInfo }) {
  const v = run.verification;
  if (!v && !run.tasks.length) return null;
  const label = v?.status === "PASSED" ? "Checks passed" : v?.status === "FAILED" ? "Checks failed" : v?.status === "UNAVAILABLE" ? "Not tested" : "Details";
  return (
    <details className="mt-2 rounded-lg border bg-card px-3 py-2 text-sm">
      <summary className="cursor-pointer font-medium"><span className={v?.status === "FAILED" ? "text-destructive" : v?.status === "PASSED" ? "text-primary" : ""}>{label}</span><span className="font-normal text-muted-foreground"> · {run.tasks.length} task{run.tasks.length === 1 ? "" : "s"} · {num(run.credits, 1)} credits</span></summary>
      <div className="mt-3 grid gap-3"><Tasks tasks={run.tasks} />{v && <><hr /><Stages stages={v.stages} />{v.problems.length > 0 && <ul className="grid gap-1 text-xs text-muted-foreground">{v.problems.slice(0, 12).map((p, i) => <li key={i}>{p.severity === "error" ? "Error" : "Warning"}: {p.path}: {p.message}</li>)}</ul>}</>}</div>
    </details>
  );
}

export function Chat({ id, ws, selected, clearSelected, previewError, clearError }: { id: string; ws: Workspace; selected: Element | null; clearSelected: () => void; previewError: string | null; clearError: () => void }) {
  const [text, setText] = useState(""), [busy, setBusy] = useState(false), end = useRef<HTMLDivElement>(null), box = useRef<HTMLTextAreaElement>(null);
  const { data, chat, live } = ws, working = !!live || data?.run?.status === "RUNNING" || data?.run?.status === "QUEUED", waiting = chat?.runs.find((r) => r.status === "WAITING"), canEdit = data?.access !== "view";
  useEffect(() => { const k = `aib-prompt-${id}`, t = sessionStorage.getItem(k); if (t) { setText(t); sessionStorage.removeItem(k); } }, [id]);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [chat?.messages.length, live?.text, live?.activity.length, live?.tasks]);
  async function submit(prompt: string, extra: object = {}) {
    if (!prompt.trim() || busy) return;
    setBusy(true);
    try { await ws.send(prompt.trim(), { ...(selected ? { selection: { path: selected.page, index: selected.index, html: selected.html } } : {}), ...extra }); setText(""); clearSelected(); clearError(); }
    catch (e) { showError(e); } finally { setBusy(false); }
  }
  // Each run's result sits under its last message.
  const lastOf = new Map((chat?.messages ?? []).filter((m) => m.role === "assistant" && m.runId).map((m) => [m.runId, m.id]));
  return (
    <section aria-label="Conversation" className="flex h-full min-h-0 flex-col bg-background">
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {chat && !chat.messages.length && !working && <div className="py-8"><h2 className="text-xl font-semibold">What should we build?</h2><p className="mt-2 text-muted-foreground">Describe a change in your own words. To change something specific, turn on Edit in the preview and click it first.</p>
          <div className="mt-5 grid gap-2">{(data?.project.kind === "APP" ? ["Turn records into patients, with date of birth and phone number", "Add a monthly summary report", "Change the design to a professional blue theme"] : ["Change the background to white and make the navigation blue", "Add a gallery section to the home page", "Rewrite the home page for a youth sports charity"]).map((s) => <button key={s} onClick={() => { setText(s); box.current?.focus(); }} className="rounded-lg border bg-card p-3 text-left text-sm hover:border-primary">{s}</button>)}</div></div>}
        <ol className="grid gap-4">
          {chat?.messages.map((m) => { const run = m.runId && lastOf.get(m.runId) === m.id ? chat.runs.find((r) => r.id === m.runId) : undefined; return (
            <li key={m.id} className={m.role === "user" ? "ml-8 justify-self-end rounded-xl rounded-br-sm bg-primary px-4 py-2.5 text-primary-foreground" : "mr-4 min-w-0"}>
              {m.role === "user" ? <p className="whitespace-pre-wrap">{m.content}</p> : <div className="grid gap-2 leading-relaxed [&_a]:underline [&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:font-mono [&_code]:text-[.85em] [&_code]:break-words [&_li]:ml-5 [&_ol]:list-decimal [&_ul]:list-disc"><Markdown>{m.content}</Markdown></div>}
              {run && <Result run={run} />}
              {run && run.id === waiting?.id && canEdit && <div className="mt-3 flex gap-2"><Button variant="destructive" size="sm" disabled={busy} onClick={() => submit("Yes, go ahead and remove that data.", { confirm: true })}>Yes, remove the data</Button><Button variant="outline" size="sm" onClick={() => attempt(() => api(`/projects/${id}/cancel`, "POST")).then(ws.refresh)}>No, keep it</Button></div>}
            </li>); })}
        </ol>
        {live && <div role="status" className="mt-4 grid gap-3 rounded-xl border border-primary/25 bg-accent/60 p-4"><p className="flex items-start gap-2 font-medium"><LoaderCircle className="mt-1 size-4 shrink-0 animate-spin text-primary" aria-hidden />{live.status}</p>
          {live.tasks.length > 0 && <Tasks tasks={live.tasks} />}
          {live.text && <p className="line-clamp-4 text-sm whitespace-pre-wrap text-muted-foreground">{live.text}</p>}
          {live.activity.length > 0 && <ul className="font-mono text-xs text-muted-foreground">{live.activity.slice(-5).map((a, i) => <li key={i} className="truncate">{a}</li>)}</ul>}</div>}
        <div ref={end} />
      </div>
      {canEdit && <div className="border-t bg-card p-3">
        {data && !data.aiReady && <p className="mb-2 rounded-md bg-gold/20 p-2 text-sm">AI is not set up on this server yet. An administrator needs to add a provider key. Visual and code editing work without it.</p>}
        {previewError && !working && <div className="mb-2 flex items-start gap-2 rounded-md border border-destructive/40 p-2 text-sm"><CircleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden /><span className="min-w-0 flex-1 break-words">{previewError}</span><Button size="sm" variant="outline" disabled={busy} onClick={() => submit(`Fix this error from the preview:\n${previewError}`)}>Fix it</Button><Button size="icon-sm" variant="ghost" aria-label="Dismiss" onClick={clearError}><X /></Button></div>}
        {selected && <p className="mb-2 flex items-center gap-2 rounded-md bg-accent px-2 py-1 text-sm"><MousePointerClick className="size-4" aria-hidden /><span className="truncate">Changing: {selected.text?.slice(0, 60) || `<${selected.tag}>`}</span><button className="ml-auto" aria-label="Clear selection" onClick={clearSelected}><X className="size-4" /></button></p>}
        <form onSubmit={(e) => { e.preventDefault(); void submit(text); }} className="flex items-end gap-2 rounded-lg border border-input p-2 focus-within:border-primary">
          <label className="sr-only" htmlFor="prompt">Message</label>
          <textarea id="prompt" ref={box} rows={Math.min(8, Math.max(2, text.split("\n").length))} value={text} maxLength={12000} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); if (!working) void submit(text); } }} placeholder={working ? "The AI is working. Write your next request here." : "Describe a change or ask a question"} className="flex-1 resize-none bg-transparent px-1 outline-none" />
          {working ? <Button type="button" size="icon" variant="outline" aria-label="Stop" onClick={() => attempt(() => api(`/projects/${id}/cancel`, "POST"), "Stopping")}><Square /></Button> : <Button size="icon" aria-label="Send" disabled={busy || !text.trim()}><SendHorizontal /></Button>}
        </form>
        <p className="mt-1.5 text-xs text-muted-foreground">{num(Math.max(0, data?.creditsLeft ?? 0))} AI credits left this month</p>
      </div>}
    </section>
  );
}
