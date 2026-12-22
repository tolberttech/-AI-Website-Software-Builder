"use client";
import { Copy, FolderInput, MoreHorizontal, Pencil, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { Panel, Shell } from "@/components/shell";
import { DRAFT_KEY } from "@/components/prompt-start";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { api, attempt, showError, useApi, when } from "@/lib/client";

type P = { id: string; name: string; folder: string; kind: "WEBSITE" | "APP"; updatedAt: string; siteUrl: string | null; shared: boolean; run: string | null; deployment: { status: string; url: string | null; provider: string } | null };
type T = { id: string; name: string; category: string; tagline: string; colors: string[] };
const APP_WORDS = /\b(system|app|application|platform|dashboard|crm|erp|saas|portal|management|inventory|booking|tracker|database|log ?in)\b/i;

export default function Page() { return <Suspense><Dashboard /></Suspense>; }
function Dashboard() {
  const { data, error, mutate } = useApi<{ projects: P[] }>("/projects"), q = useSearchParams(), [open, setOpen] = useState(false), [draft, setDraft] = useState(""), [folder, setFolder] = useState<string | null>(null), [search, setSearch] = useState("");
  const [editing, setEditing] = useState<{ p: P; mode: "edit" | "delete" } | null>(null);
  useEffect(() => { if (q.get("new")) { setDraft(sessionStorage.getItem(DRAFT_KEY) ?? ""); sessionStorage.removeItem(DRAFT_KEY); setOpen(true); } }, [q]);
  const folders = [...new Set((data?.projects ?? []).map((p) => p.folder).filter(Boolean))].sort();
  const shown = data?.projects.filter((p) => (folder === null || p.folder === folder) && p.name.toLowerCase().includes(search.toLowerCase()));
  return (
    <Shell title="Projects" action={<Button onClick={() => { setDraft(""); setOpen(true); }}><Plus />New project</Button>}>
      {() => <>
        {error && <p className="text-destructive">{error.message}</p>}
        {!!data?.projects.length && <div className="mb-5 flex flex-wrap items-center gap-2"><Input type="search" aria-label="Search projects" placeholder="Search projects" value={search} onChange={(e) => setSearch(e.target.value)} className="w-56 bg-card" />
          {folders.length > 0 && [null, ...folders].map((f) => <Button key={f ?? "all"} size="sm" variant={folder === f ? "secondary" : "ghost"} aria-pressed={folder === f} onClick={() => setFolder(f)}>{f ?? "All"}</Button>)}</div>}
        {data && !data.projects.length && <Panel className="py-14 text-center"><h2 className="text-xl font-semibold">Start your first project</h2><p className="mx-auto mt-2 mb-6 max-w-md text-muted-foreground">Describe what you need, pick a template, or bring in something you already have.</p><Button size="lg" onClick={() => setOpen(true)}><Plus />New project</Button></Panel>}
        <ul className="grid gap-3">{shown?.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border bg-card p-4 hover:border-input">
            <div className="min-w-0 flex-1"><Link href={`/projects/${p.id}`} className="font-semibold hover:underline">{p.name}</Link><p className="mt-0.5 text-sm text-muted-foreground">{p.kind === "APP" ? "Application" : "Website"} · Updated {when(p.updatedAt)}{p.folder && ` · ${p.folder}`}{p.shared && " · Shared with you"}</p></div>
            {p.run === "RUNNING" || p.run === "QUEUED" ? <Badge>AI working</Badge> : p.run === "WAITING" ? <Badge className="bg-gold text-night">Needs your answer</Badge> : p.run === "FAILED" ? <Badge variant="destructive">Needs attention</Badge> : null}
            {(p.siteUrl || (p.deployment?.status === "LIVE" && p.deployment.url)) && <a className="text-sm font-medium text-primary underline" href={p.siteUrl ?? p.deployment!.url!} target="_blank" rel="noreferrer">{!p.siteUrl && p.deployment?.provider === "github" ? "Repository" : "Live"}</a>}
            <DropdownMenu><DropdownMenuTrigger asChild><Button variant="ghost" size="icon" aria-label={`Options for ${p.name}`}><MoreHorizontal /></Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {!p.shared && <DropdownMenuItem onSelect={() => setEditing({ p, mode: "edit" })}><Pencil />Rename or move</DropdownMenuItem>}
                <DropdownMenuItem onSelect={() => attempt(() => api(`/projects/${p.id}/duplicate`, "POST"), "Project copied").then(() => mutate())}><Copy />Duplicate</DropdownMenuItem>
                {p.shared ? <DropdownMenuItem onSelect={() => attempt(() => api(`/projects/${p.id}/leave`, "POST"), "You left the project").then(() => mutate())}><FolderInput />Leave project</DropdownMenuItem>
                  : <DropdownMenuItem variant="destructive" onSelect={() => setEditing({ p, mode: "delete" })}><Trash2 />Delete</DropdownMenuItem>}
              </DropdownMenuContent></DropdownMenu>
          </li>))}</ul>
        <NewProject key={draft} open={open} setOpen={setOpen} draft={draft} />
        <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)}><DialogContent>
          {editing?.mode === "edit" ? <form className="grid gap-4" onSubmit={async (e) => { e.preventDefault(); if (await attempt(() => api(`/projects/${editing.p.id}`, "PATCH", Object.fromEntries(new FormData(e.currentTarget))))) { setEditing(null); mutate(); } }}>
            <DialogHeader><DialogTitle>Rename or move</DialogTitle><DialogDescription>Use the same folder name on several projects to group them.</DialogDescription></DialogHeader>
            <div className="grid gap-2"><Label htmlFor="pname">Name</Label><Input id="pname" name="name" required maxLength={80} defaultValue={editing.p.name} /></div><div className="grid gap-2"><Label htmlFor="pfolder">Folder</Label><Input id="pfolder" name="folder" maxLength={60} defaultValue={editing.p.folder} /></div><Button>Save</Button></form>
          : editing && <><DialogHeader><DialogTitle>Delete {editing.p.name}?</DialogTitle><DialogDescription>This permanently deletes its files, versions, form messages and preview database, and takes down its page on our subdomain. Copies on GitHub, Vercel or Netlify stay.</DialogDescription></DialogHeader>
            <div className="flex justify-end gap-2"><Button variant="outline" onClick={() => setEditing(null)}>Keep it</Button><Button variant="destructive" onClick={async () => { if (await attempt(() => api(`/projects/${editing.p.id}`, "DELETE"), "Project deleted")) { setEditing(null); mutate(); } }}>Delete project</Button></div></>}
        </DialogContent></Dialog>
      </>}
    </Shell>
  );
}

function NewProject({ open, setOpen, draft }: { open: boolean; setOpen: (o: boolean) => void; draft: string }) {
  const router = useRouter(), { data } = useApi<{ templates: T[] }>(open ? "/templates" : null);
  const [prompt, setPrompt] = useState(draft), [kind, setKind] = useState<"WEBSITE" | "APP" | null>(null), [name, setName] = useState(""), [busy, setBusy] = useState(false), [repo, setRepo] = useState("");
  const chosen = kind ?? (APP_WORDS.test(prompt) && !/\b(website|landing page|blog)\b/i.test(prompt) ? "APP" : "WEBSITE");
  const title = name.trim() || prompt.trim().replace(/^(please\s+)?(build|create|make|design)( me)?( an?| the| my| our)?\s+/i, "").split(/[.\n,]/)[0].slice(0, 50).replace(/^./, (c) => c.toUpperCase()) || "My project";
  const act = async (fn: () => Promise<{ id: string }>) => { setBusy(true); try { const { id } = await fn(); router.push(`/projects/${id}`); } catch (e) { showError(e); setBusy(false); } };
  const describe = () => act(async () => {
    const p = await api<{ id: string }>("/projects", "POST", { name: title, kind: chosen });
    // The project exists either way; if the AI cannot start, the workspace opens with the request ready to send.
    await api(`/projects/${p.id}/runs`, "POST", { prompt }).catch((e) => { showError(e); sessionStorage.setItem(`aib-prompt-${p.id}`, prompt); });
    return p;
  });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader><DialogTitle>New project</DialogTitle><DialogDescription>Describe it, start from a template, or import existing work.</DialogDescription></DialogHeader>
        <div className="grid gap-2"><Label htmlFor="name">Project name</Label><Input id="name" value={name} maxLength={80} placeholder={prompt ? title : "You can change this later"} onChange={(e) => setName(e.target.value)} /></div>
        <Tabs defaultValue="describe">
          <TabsList><TabsTrigger value="describe">Describe</TabsTrigger><TabsTrigger value="template">Template</TabsTrigger><TabsTrigger value="import">Import</TabsTrigger></TabsList>
          <TabsContent value="describe" className="grid gap-4 pt-2">
            <Label htmlFor="prompt">What do you want to build?</Label>
            <Textarea id="prompt" rows={6} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="A website for our youth football club in Kumasi, with fixtures, the team, sponsors and a way for new players to contact us." />
            <fieldset className="grid gap-2 sm:grid-cols-2"><legend className="mb-2 text-sm font-medium">Type</legend>
              {([["WEBSITE", "Website", "Pages people read, with contact forms"], ["APP", "Application", "Accounts, a database, dashboards and business rules"]] as const).map(([k, t, d]) => <label key={k} className="flex cursor-pointer gap-3 rounded-lg border p-3 has-checked:border-primary has-checked:bg-accent"><input type="radio" name="kind" className="mt-1 accent-primary" checked={chosen === k} onChange={() => setKind(k)} /><span><span className="block font-medium">{t}</span><span className="text-sm text-muted-foreground">{d}</span></span></label>)}</fieldset>
            <Button size="lg" disabled={busy || prompt.trim().length < 2} onClick={describe}>{busy ? "Creating…" : "Start building"}</Button>
          </TabsContent>
          <TabsContent value="template" className="pt-2">
            <div className="grid gap-3 sm:grid-cols-2">{data?.templates.map((t) => <button key={t.id} disabled={busy} onClick={() => act(() => api("/projects", "POST", { name: name.trim() || `My ${t.name.toLowerCase()} website`, kind: "WEBSITE", template: t.id }))} className="overflow-hidden rounded-lg border text-left hover:border-primary disabled:opacity-60">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/templates/${t.id}.webp`} alt="" width={960} height={640} loading="lazy" className="aspect-[3/2] w-full border-b object-cover object-top" /><span className="block p-3"><span className="block font-medium">{t.name}</span><span className="block text-sm text-muted-foreground">{t.category}</span></span></button>)}
              <button disabled={busy} onClick={() => act(() => api("/projects", "POST", { name: name.trim() || "My application", kind: "APP" }))} className="rounded-lg border bg-accent p-4 text-left hover:border-primary"><span className="block font-medium">Full-stack application</span><span className="text-sm text-muted-foreground">Accounts, roles, records, search, reports, files and notifications on PostgreSQL. Tested and ready to extend. Needs the Professional plan.</span></button></div>
          </TabsContent>
          <TabsContent value="import" className="grid gap-5 pt-2">
            <div className="grid gap-2"><Label htmlFor="zip">Zip file, up to 60 MB</Label><Input id="zip" type="file" accept=".zip" disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; if (f) void act(() => api(`/projects/import?${new URLSearchParams({ name: name.trim() || f.name.replace(/\.zip$/i, "").slice(0, 80) })}`, "POST", f)); }} /></div>
            <form className="grid gap-2" onSubmit={(e) => { e.preventDefault(); void act(() => api("/projects/import-github", "POST", { repo })); }}><Label htmlFor="repo">GitHub repository</Label><div className="flex gap-2"><Input id="repo" required value={repo} onChange={(e) => setRepo(e.target.value)} placeholder="owner/repository" /><Button disabled={busy}>Import</Button></div><p className="text-sm text-muted-foreground">For a private repository, connect GitHub in Account first.</p></form>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
