"use client";
import { ArrowLeft, Code2, Download, Eye, MessageSquare, PanelLeft, Redo2, Rocket, Settings, Undo2 } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useState } from "react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { useMe, VerifyNotice } from "@/components/shell";
import { Chat } from "@/components/workspace/chat";
import { DeployDialog } from "@/components/workspace/deploy";
import { type Element, Preview } from "@/components/workspace/preview";
import { Sidebar } from "@/components/workspace/sidebar";
import { useProject } from "@/components/workspace/use-project";
import { api, attempt } from "@/lib/client";

const CodePane = dynamic(() => import("@/components/workspace/code"), { ssr: false, loading: () => <p className="p-6 text-muted-foreground">Loading editor…</p> });

export default function Workspace() {
  const { id } = useParams<{ id: string }>(), { me } = useMe(), ws = useProject(id), { data } = ws;
  const [file, setFile] = useState<string | null>(null), [view, setView] = useState<"preview" | "code">("preview"), [side, setSide] = useState(true), [mobile, setMobile] = useState<"files" | "chat" | "work">("chat");
  const [selected, setSelected] = useState<Element | null>(null), [error, setError] = useState<string | null>(null), [deploying, setDeploying] = useState(false), clear = useCallback(() => setSelected(null), []);
  if (ws.error) return <main className="grid min-h-dvh place-content-center gap-4 p-6 text-center"><h1 className="text-2xl font-bold">{ws.error.status === 404 ? "Project not found" : "This project could not be opened"}</h1><p className="text-muted-foreground">{ws.error.message}</p><Button asChild><Link href="/dashboard">Back to projects</Link></Button></main>;
  if (!me || !data) return <p className="p-10 text-muted-foreground">Loading project…</p>;
  const canEdit = data.access !== "view", step = (d: "undo" | "redo") => attempt(() => api(`/projects/${id}/${d}`, "POST")).then(ws.refresh);
  const openFile = (p: string | null) => { setFile(p); if (p) { setView("code"); setMobile("work"); } };
  return (
    <div className="flex h-dvh flex-col">
      <header className="flex items-center gap-1 border-b bg-night px-2 py-2 text-white [&_button:hover]:bg-white/15 [&_button:hover]:text-white">
        <Button size="icon-sm" variant="ghost" asChild><Link href="/dashboard" aria-label="Back to projects" className="hover:bg-white/15! hover:text-white!"><ArrowLeft /></Link></Button>
        <Button size="icon-sm" variant="ghost" className="max-md:hidden" aria-label="Show or hide files" aria-pressed={side} onClick={() => setSide(!side)}><PanelLeft /></Button>
        <h1 className="ml-1 truncate font-semibold">{data.project.name}</h1>
        <span className="ml-2 text-xs text-white/65 max-sm:hidden" role="status">{ws.online ? "All changes saved" : "Reconnecting…"}</span>
        <span className="flex-1" />
        {canEdit && <><Button size="icon-sm" variant="ghost" disabled={!data.undo} aria-label={data.undo ? `Undo: ${data.undo}` : "Undo"} title={data.undo ? `Undo: ${data.undo}` : undefined} onClick={() => step("undo")}><Undo2 /></Button><Button size="icon-sm" variant="ghost" disabled={!data.redo} aria-label={data.redo ? `Redo: ${data.redo}` : "Redo"} onClick={() => step("redo")}><Redo2 /></Button></>}
        <Button size="sm" variant="ghost" className="max-sm:px-2" onClick={() => attempt(async () => { const r = await fetch(`/api/projects/${id}/download`); if (!r.ok) { const j = await r.json(); throw Object.assign(new Error(j.error), { code: j.code }); } const a = document.createElement("a"); a.href = URL.createObjectURL(await r.blob()); a.download = `${data.project.siteSlug}.zip`; a.click(); URL.revokeObjectURL(a.href); })}><Download /><span className="max-sm:sr-only">Export</span></Button>
        {canEdit && <Button size="sm" variant="ghost" asChild className="hover:bg-white/15! hover:text-white! max-sm:px-2"><Link href={`/projects/${id}/settings`}><Settings /><span className="max-sm:sr-only">Settings</span></Link></Button>}
        {canEdit && <Button size="sm" className="ml-1 bg-gold! text-night! hover:brightness-110" onClick={() => setDeploying(true)}><Rocket />Publish</Button>}
      </header>
      <VerifyNotice me={me} />
      <div className={cn("grid min-h-0 flex-1 max-md:grid-cols-1", side ? "md:grid-cols-[minmax(0,13rem)_minmax(0,19rem)_minmax(0,1fr)] xl:grid-cols-[16rem_24rem_minmax(0,1fr)]" : "md:grid-cols-[minmax(0,19rem)_minmax(0,1fr)] xl:grid-cols-[24rem_minmax(0,1fr)]")}>
        <div className={cn("min-h-0 border-r", mobile !== "files" && "max-md:hidden", !side && "md:hidden")}><Sidebar id={id} ws={ws} active={file} open={openFile} /></div>
        <div className={cn("min-h-0 border-r", mobile !== "chat" && "max-md:hidden")}><Chat id={id} ws={ws} selected={selected} clearSelected={clear} previewError={error} clearError={() => setError(null)} /></div>
        <main className={cn("relative flex min-h-0 min-w-0 flex-col", mobile !== "work" && "max-md:hidden")}>
          <div role="tablist" className="flex gap-1 border-b bg-card p-1.5">{([["preview", Eye, "Preview"], ["code", Code2, "Code"]] as const).map(([v, I, l]) => <button key={v} role="tab" aria-selected={view === v} onClick={() => setView(v)} className="flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm aria-selected:bg-accent aria-selected:font-medium"><I className="size-4" aria-hidden />{l}</button>)}</div>
          <div className={cn("min-h-0 flex-1", view !== "preview" && "hidden")}><Preview id={id} ws={ws} selected={selected} setSelected={setSelected} onError={setError} /></div>
          {view === "code" && <div className="min-h-0 flex-1">{file && data.files.some((f) => f.path === file) ? <CodePane key={file} id={id} path={file} hash={data.files.find((f) => f.path === file)?.hash} readOnly={!canEdit} onSaved={ws.refresh} ask={async (p) => { await ws.send(p); setMobile("chat"); }} /> : <p className="p-8 text-muted-foreground">Choose a file on the left to open it.</p>}</div>}
        </main>
      </div>
      <nav aria-label="Panels" className="grid grid-cols-3 border-t bg-card md:hidden">{([["files", PanelLeft, "Files"], ["chat", MessageSquare, "Chat"], ["work", Eye, "Preview"]] as const).map(([m, I, l]) => <button key={m} aria-current={mobile === m ? "true" : undefined} onClick={() => setMobile(m)} className={cn("flex flex-col items-center gap-0.5 py-2 text-xs", mobile === m ? "font-semibold text-primary" : "text-muted-foreground")}><I className="size-5" aria-hidden />{l}</button>)}</nav>
      <DeployDialog id={id} ws={ws} open={deploying} setOpen={setDeploying} />
    </div>
  );
}
