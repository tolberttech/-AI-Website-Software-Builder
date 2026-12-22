"use client";
import { ChevronRight, File, FilePlus2, Folder, History, Pencil, Search, Trash2, Upload } from "lucide-react";
import { useMemo, useState } from "react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, attempt, useApi, when } from "@/lib/client";
import type { Workspace } from "./use-project";

type Node = { name: string; path: string; children?: Node[] };
function tree(paths: string[]): Node[] {
  const root: Node[] = [];
  for (const p of paths) { let level = root; p.split("/").forEach((name, i, all) => { const path = all.slice(0, i + 1).join("/"), leaf = i === all.length - 1; let n = level.find((x) => x.name === name && !!x.children === !leaf); if (!n) level.push((n = { name, path, ...(leaf ? {} : { children: [] }) })); if (!leaf) level = n.children!; }); }
  const sort = (l: Node[]) => { l.sort((a, b) => Number(!!b.children) - Number(!!a.children) || a.name.localeCompare(b.name)); l.forEach((n) => n.children && sort(n.children)); return l; };
  return sort(root);
}
function Tree({ nodes, open, active, depth = 0 }: { nodes: Node[]; open: (p: string) => void; active: string | null; depth?: number }) {
  return <ul>{nodes.map((n) => <li key={n.path}>{n.children ? <details open={depth < 1}><summary className="flex cursor-pointer list-none items-center gap-1.5 rounded px-2 py-1 text-sm hover:bg-muted [details[open]>&>svg:first-child]:rotate-90" style={{ paddingLeft: depth * 12 + 8 }}><ChevronRight className="size-3.5 transition-transform" aria-hidden /><Folder className="size-3.5 text-gold" aria-hidden />{n.name}</summary><Tree nodes={n.children} open={open} active={active} depth={depth + 1} /></details>
    : <button onClick={() => open(n.path)} aria-current={active === n.path ? "true" : undefined} className={cn("flex w-full items-center gap-1.5 rounded px-2 py-1 text-left text-sm hover:bg-muted", active === n.path && "bg-accent font-medium")} style={{ paddingLeft: depth * 12 + 26 }}><File className="size-3.5 shrink-0 text-muted-foreground" aria-hidden /><span className="truncate">{n.name}</span></button>}</li>)}</ul>;
}

export function Sidebar({ id, ws, active, open }: { id: string; ws: Workspace; active: string | null; open: (p: string | null) => void }) {
  const [tab, setTab] = useState<"files" | "search" | "history">("files"), [q, setQ] = useState(""), files = ws.data?.files, nodes = useMemo(() => tree((files ?? []).map((f) => f.path)), [files]), canEdit = ws.data?.access !== "view", rev = ws.data?.project.rev;
  const { data: found } = useApi<{ results: { path: string; line: number; text: string }[] }>(tab === "search" && q.length > 1 ? `/projects/${id}/search?${new URLSearchParams({ q })}&r=${rev}` : null);
  const { data: hist, mutate } = useApi<{ full: boolean; versions: { id: string; number: number; label: string; createdAt: string; published: boolean }[] }>(tab === "history" ? `/projects/${id}/versions?r=${rev}` : null);
  const act = (fn: () => Promise<unknown>, ok?: string) => attempt(fn, ok).then((r) => { void ws.refresh(); return r; });
  const add = async () => { const path = prompt("New file path, such as contact.html"); if (path && (await act(() => api(`/projects/${id}/file`, "PUT", { path, text: "", baseHash: null })))) open(path); };
  const rename = async () => { const to = prompt("New path", active!); if (to && to !== active && (await act(() => api(`/projects/${id}/rename`, "POST", { from: active, to })))) open(to); };
  const remove = async () => { if (confirm(`Delete ${active}? You can undo this.`) && (await act(() => api(`/projects/${id}/file?${new URLSearchParams({ path: active! })}`, "DELETE")))) open(null); };
  return (
    <div className="flex h-full min-h-0 flex-col bg-card">
      <div role="tablist" className="flex gap-1 border-b p-1.5">{([["files", Folder, "Files"], ["search", Search, "Search"], ["history", History, "History"]] as const).map(([t, I, l]) => <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className="flex flex-1 items-center justify-center gap-1 rounded-md px-1 py-1.5 text-[13px] aria-selected:bg-accent aria-selected:font-medium"><I className="size-3.5" aria-hidden />{l}</button>)}</div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {tab === "files" && <>{canEdit && <div className="mb-2 flex gap-1"><Button size="sm" variant="outline" onClick={add}><FilePlus2 />New</Button><Button size="sm" variant="outline" asChild><label><Upload />Upload<input type="file" className="sr-only" accept="image/*,.pdf,.woff2" onChange={(e) => { const f = e.target.files?.[0]; if (f) void act(() => api(`/projects/${id}/upload?${new URLSearchParams({ name: f.name })}`, "POST", f), "Uploaded to assets"); e.target.value = ""; }} /></label></Button>{active && <><Button size="icon-sm" variant="ghost" aria-label={`Rename ${active}`} onClick={rename}><Pencil /></Button><Button size="icon-sm" variant="ghost" aria-label={`Delete ${active}`} onClick={remove}><Trash2 /></Button></>}</div>}
          {nodes.length ? <Tree nodes={nodes} open={open} active={active} /> : <p className="p-2 text-sm text-muted-foreground">No files yet. Ask the AI to build something.</p>}</>}
        {tab === "search" && <><Input type="search" autoFocus aria-label="Search in files" placeholder="Search in files" value={q} onChange={(e) => setQ(e.target.value)} /><ul className="mt-2 grid gap-1">{found?.results.map((r, i) => <li key={i}><button onClick={() => open(r.path)} className="w-full rounded p-2 text-left text-xs hover:bg-muted"><span className="block font-medium">{r.path}:{r.line}</span><span className="block truncate font-mono text-muted-foreground">{r.text}</span></button></li>)}</ul>{found && !found.results.length && <p className="p-2 text-sm text-muted-foreground">Nothing found.</p>}</>}
        {tab === "history" && <>{canEdit && <Button size="sm" variant="outline" className="mb-2 w-full" onClick={() => { const label = prompt("Name this version"); if (label) void act(() => api(`/projects/${id}/versions`, "POST", { label }), "Version saved").then(() => mutate()); }}>Save a version</Button>}
          <ol className="grid gap-1">{hist?.versions.map((v) => <li key={v.id} className="group rounded-md p-2 text-sm hover:bg-muted"><p className="line-clamp-2 font-medium">{v.number}. {v.label}</p><div className="mt-0.5 flex items-center justify-between"><span className="text-xs text-muted-foreground">{when(v.createdAt)}{v.published && " · Live"}</span>{canEdit && <button className="text-xs font-medium text-primary underline" onClick={() => confirm(`Restore version ${v.number}? The current state is saved first.`) && act(() => api(`/projects/${id}/versions/${v.id}/restore`, "POST"), `Version ${v.number} restored`).then(() => mutate())}>Restore</button>}</div></li>)}</ol>
          {hist && !hist.full && <p className="p-2 text-xs text-muted-foreground">Showing the last 3 versions. <a href="/billing" className="underline">Professional</a> keeps the full history.</p>}</>}
      </div>
    </div>
  );
}
