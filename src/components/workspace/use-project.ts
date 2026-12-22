"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, useApi } from "@/lib/client";

export type Stage = { name: string; status: "passed" | "failed" | "skipped"; ms: number; note?: string };
export type Project = {
  project: { id: string; name: string; kind: "WEBSITE" | "APP"; runtime: string; rev: number; previewUrl: string; siteUrl: string | null; siteSlug: string };
  files: { path: string; hash: string; size: number }[]; sandbox: { status: string; error: string | null; rev: number } | null;
  build: { id: string; status: string; stages: Stage[] } | null; run: { id: string; status: string } | null;
  undo: string | null; redo: string | null; limits: Record<string, number | boolean>; creditsLeft: number; access: "own" | "edit" | "view"; aiReady: boolean;
};
export type Task = { id: string; agent: string; title: string; status: string };
export type RunInfo = { id: string; status: string; credits: number; plan: { message: string } | null; question: { kind: string; statement: string } | null; verification: { status: string; stages: Stage[]; problems: { path: string; message: string; severity: string }[] } | null; tasks: Task[] };
export type Message = { id: string; role: "user" | "assistant"; content: string; runId: string | null; createdAt: string };
export type Live = { runId: string; status: string; text: string; tasks: Task[]; activity: string[] };
type Event = { id: number; runId: string; type: string; data: Record<string, string> & { tasks?: Task[] } };

const empty = (runId: string): Live => ({ runId, status: "Starting", text: "", tasks: [], activity: [] });
function reduce(l: Live | null, e: Event): Live {
  const s = l?.runId === e.runId ? { ...l } : empty(e.runId);
  if (e.type === "status") s.status = e.data.text;
  if (e.type === "text") s.text = (s.text + e.data.text).slice(-4000);
  if (e.type === "plan") { s.tasks = (e.data.tasks ?? []).map((t) => ({ ...t, status: "PENDING" })); s.status = e.data.message; }
  if (e.type === "task") { s.tasks = s.tasks.map((t) => (t.id === e.data.id ? { ...t, status: e.data.status } : t)); if (e.data.status === "RUNNING") { s.status = e.data.title; s.text = ""; } }
  if (e.type === "file") s.activity = [...s.activity, `${e.data.action} ${e.data.path}`].slice(-60);
  if (e.type === "check") s.activity = [...s.activity, `${e.data.name}: ${e.data.status}${e.data.note ? ` (${e.data.note})` : ""}`].slice(-60);
  return s;
}

/** Project data kept current by a server-sent event stream. */
export function useProject(id: string) {
  const project = useApi<Project>(`/projects/${id}`), chat = useApi<{ messages: Message[]; runs: RunInfo[]; cursor: number }>(`/projects/${id}/messages`);
  const [live, setLive] = useState<Live | null>(null), [online, setOnline] = useState(true);
  const cursor = useRef(0), ready = !!chat.data, { mutate: reload } = project, { mutate: reloadChat } = chat;
  const refresh = useCallback(() => Promise.all([reload(), reloadChat()]), [reload, reloadChat]);
  const activeRun = project.data?.run?.id;

  // Rebuild the live view after a page reload in the middle of a run.
  useEffect(() => { if (activeRun) setLive((l) => l ?? empty(activeRun)); }, [activeRun]);
  useEffect(() => {
    if (!ready) return;
    cursor.current = Math.max(cursor.current, chat.data?.cursor ?? 0);
    let es: EventSource, timer: ReturnType<typeof setTimeout>, stopped = false;
    const open = () => {
      es = new EventSource(`/api/projects/${id}/events?after=${cursor.current}`);
      es.onopen = () => setOnline(true);
      es.addEventListener("run", (m) => { const e = JSON.parse((m as MessageEvent).data) as Event; cursor.current = e.id; if (e.type === "done") { setLive(null); void refresh(); } else setLive((l) => reduce(l, e)); });
      es.addEventListener("state", (m) => {
        // A run cancelled before it started has no "done" event.
        const run = (JSON.parse((m as MessageEvent).data) as { run: { id: string; status: string } | null }).run;
        if (run && !["QUEUED", "RUNNING"].includes(run.status)) setLive((l) => (l?.runId === run.id ? null : l));
        void refresh();
      });
      es.onerror = () => { es.close(); if (!stopped) { setOnline(false); timer = setTimeout(open, 1500); } };
    };
    open();
    return () => { stopped = true; clearTimeout(timer); es.close(); };
    // The stream starts once, after the first chat load supplies its cursor.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, ready]);
  const send = useCallback(async (prompt: string, extra: object = {}) => {
    const r = await api<{ id: string }>(`/projects/${id}/runs`, "POST", { prompt, ...extra });
    setLive(empty(r.id));
    await refresh();
  }, [id, refresh]);
  return { data: project.data, error: project.error, chat: chat.data, live, online, refresh, send };
}
export type Workspace = ReturnType<typeof useProject>;
