"use client";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { Panel, Shell } from "@/components/shell";
import { DeployList, type Deployment } from "@/components/workspace/deploy";
import type { Project } from "@/components/workspace/use-project";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { api, attempt, useApi, when } from "@/lib/client";

type Field = { key: string; label: string; hint?: string; secret?: boolean; optional?: boolean };
type Settings = { env: { key: string; updatedAt: string }[]; integrations: string[]; domains: { id: string; hostname: string; verifyToken: string; verifiedAt: string | null; target: string }[]; members: { id: string; name: string; email: string; role: string }[]; catalog: { type: string; name: string; category: string; docs: string; fields: Field[] }[] };
type FullProject = Project & { project: { description: string; folder: string } };
const Copy = ({ value }: { value: string }) => <button type="button" className="rounded bg-muted px-1.5 py-0.5 text-left font-mono text-xs break-all" title="Copy" onClick={() => attempt(() => navigator.clipboard.writeText(value), "Copied")}>{value}</button>;

export default function ProjectSettings() {
  const { id } = useParams<{ id: string }>(), router = useRouter(), base = `/projects/${id}`, [open, setOpen] = useState<string | null>(null);
  const p = useApi<FullProject>(base), s = useApi<Settings>(`${base}/settings`), d = useApi<{ deployments: Deployment[]; publishedId: string | null }>(`${base}/deployments`), f = useApi<{ submissions: { id: string; form: string; data: Record<string, string>; createdAt: string }[] }>(`${base}/forms`);
  const refresh = () => { void p.mutate(); void s.mutate(); void d.mutate(); void f.mutate(); };
  const act = (path: string, method: string, data?: unknown, ok?: string) => attempt(() => api(base + path, method, data), ok).then((done) => { refresh(); return done; });
  const form = (path: string, method: string, ok: string, map: (v: Record<string, string>) => unknown = (v) => v) => (e: React.FormEvent<HTMLFormElement>) => { e.preventDefault(); const el = e.currentTarget; void act(path, method, map(Object.fromEntries(new FormData(el)) as Record<string, string>), ok).then((done) => { if (done && method !== "PATCH" && path !== "/site-slug") { el.reset(); setOpen(null); } }); };
  const own = p.data?.access === "own", app = p.data?.project.runtime !== "STATIC";
  return (
    <Shell title={p.data ? `${p.data.project.name} settings` : "Project settings"} action={<Button variant="outline" asChild><Link href={`/projects/${id}`}><ArrowLeft />Back to workspace</Link></Button>}>{() => p.error || s.error ? <p className="text-muted-foreground">{(p.error ?? s.error)!.message}</p> : p.data && s.data ? <div className="grid gap-6">
      <Panel title="Details"><form className="grid max-w-md gap-4" onSubmit={form("", "PATCH", "Saved")}>
        <div className="grid gap-2"><Label htmlFor="name">Name</Label><Input id="name" name="name" required maxLength={80} defaultValue={p.data.project.name} /></div>
        <div className="grid gap-2"><Label htmlFor="description">Description</Label><Textarea id="description" name="description" maxLength={500} defaultValue={p.data.project.description} /></div>
        <div className="grid gap-2"><Label htmlFor="folder">Folder</Label><Input id="folder" name="folder" maxLength={60} defaultValue={p.data.project.folder} placeholder="None" /></div>
        <Button className="justify-self-start">Save</Button></form></Panel>

      <Panel title="Preview link" text="Anyone with this link can see the preview. Make a new link to stop the old one working."><div className="flex flex-wrap items-center gap-3"><Copy value={p.data.project.previewUrl} />{own && <Button size="sm" variant="outline" onClick={() => act("/preview-link", "POST", undefined, "New link made. The old one no longer works.")}>Make a new link</Button>}</div></Panel>

      {!app && own && <Panel title="Site address" text={p.data.project.siteUrl ? "Your website is live. Changing the address breaks the old one." : "Used when you publish to our subdomain."}><form className="flex max-w-md items-end gap-2" onSubmit={form("/site-slug", "PUT", "Address saved")}><div className="grid flex-1 gap-2"><Label htmlFor="slug">Address name</Label><Input id="slug" name="slug" required defaultValue={p.data.project.siteSlug} /></div><Button variant="outline">Save</Button></form>
        {p.data.project.siteUrl && <div className="mt-4 flex flex-wrap items-center gap-3 text-sm"><a className="text-primary underline" href={p.data.project.siteUrl} target="_blank" rel="noreferrer">{p.data.project.siteUrl}</a><Button size="sm" variant="outline" onClick={() => confirm("Take this website offline?") && act("/unpublish", "POST", undefined, "The website is offline")}>Take offline</Button></div>}</Panel>}

      {!app && <Panel title="Custom domains" text="Use your own domain for the website published on our subdomain. HTTPS is set up automatically once the DNS records are correct.">
        <ul className="grid gap-4">{s.data.domains.map((x) => <li key={x.id} className="rounded-lg border p-4 text-sm"><div className="flex flex-wrap items-center gap-2"><span className="font-medium">{x.hostname}</span><Badge variant="secondary">{x.verifiedAt ? "Verified" : "Waiting for DNS"}</Badge><span className="flex-1" />{own && <>{!x.verifiedAt && <Button size="sm" onClick={() => act(`/domains/${x.id}/verify`, "POST", undefined, "Domain verified")}>Check now</Button>}<Button size="sm" variant="outline" onClick={() => confirm(`Remove ${x.hostname}?`) && act(`/domains/${x.id}`, "DELETE")}>Remove</Button></>}</div>
          {!x.verifiedAt && <div className="mt-3 overflow-x-auto"><table className="w-full text-left"><thead className="text-xs text-muted-foreground"><tr><th className="pr-4 font-normal">Type</th><th className="pr-4 font-normal">Name</th><th className="font-normal">Value</th></tr></thead><tbody><tr><td className="py-1 pr-4">TXT</td><td className="pr-4"><Copy value={`_aib.${x.hostname}`} /></td><td><Copy value={x.verifyToken} /></td></tr><tr><td className="py-1 pr-4">CNAME</td><td className="pr-4"><Copy value={x.hostname} /></td><td><Copy value={x.target} /></td></tr></tbody></table></div>}</li>)}</ul>
        {own && <form className="mt-4 flex max-w-md items-end gap-2" onSubmit={form("/domains", "POST", "Domain added. Now create the DNS records.")}><div className="grid flex-1 gap-2"><Label htmlFor="hostname">Domain</Label><Input id="hostname" name="hostname" required placeholder="www.example.com" /></div><Button variant="outline">Add</Button></form>}</Panel>}

      <Panel title="Integrations" text="Keys are encrypted. The AI knows which services are connected, but never sees the values.">
        <ul className="divide-y">{s.data.catalog.map((i) => { const on = s.data!.integrations.includes(i.type); return <li key={i.type} className="py-3 first:pt-0"><div className="flex flex-wrap items-center gap-2"><span className="font-medium">{i.name}</span><span className="text-sm text-muted-foreground">{i.category}</span>{on && <Badge variant="secondary">Connected</Badge>}<span className="flex-1" /><Button size="sm" variant="outline" aria-expanded={open === i.type} onClick={() => setOpen(open === i.type ? null : i.type)}>{on ? "Change keys" : "Connect"}</Button>{on && <Button size="sm" variant="ghost" onClick={() => confirm(`Disconnect ${i.name}? Its keys are deleted.`) && act(`/integrations/${i.type}`, "DELETE", undefined, `${i.name} disconnected`)}>Disconnect</Button>}</div>
          {open === i.type && <form className="mt-3 grid max-w-md gap-3" onSubmit={form(`/integrations/${i.type}`, "PUT", `${i.name} connected`, (values) => ({ values }))}>{i.fields.map((x) => <div key={x.key} className="grid gap-1.5"><Label htmlFor={x.key}>{x.label}{x.optional && " (optional)"}</Label><Input id={x.key} name={x.key} type={x.secret ? "password" : "text"} autoComplete="off" required={!x.optional && !on} placeholder={on ? "Unchanged" : ""} />{x.hint && <p className="text-xs text-muted-foreground">{x.hint}</p>}</div>)}<div className="flex items-center gap-3"><Button size="sm">Save keys</Button><a className="text-sm underline" href={i.docs} target="_blank" rel="noreferrer">Where to find these</a></div></form>}</li>; })}</ul></Panel>

      <Panel title="Environment variables" text="Available to your application's server when it runs and when it is deployed to Vercel. Values cannot be read back.">
        {s.data.env.length > 0 && <ul className="mb-4 divide-y">{s.data.env.map((v) => <li key={v.key} className="flex items-center gap-3 py-2 text-sm"><code className="font-mono">{v.key}</code><span className="flex-1 text-muted-foreground">Set {when(v.updatedAt)}</span><button className="underline" onClick={() => confirm(`Delete ${v.key}?`) && act(`/env/${v.key}`, "DELETE")}>Delete</button></li>)}</ul>}
        <form className="grid max-w-xl items-end gap-2 sm:grid-cols-[1fr_1fr_auto]" onSubmit={form("/env", "PUT", "Saved. Run the project again to use it.")}><div className="grid gap-2"><Label htmlFor="key">Name</Label><Input id="key" name="key" required pattern="[A-Z][A-Z0-9_]*" title="Capital letters, numbers and underscores" placeholder="API_KEY" className="font-mono" /></div><div className="grid gap-2"><Label htmlFor="value">Value</Label><Input id="value" name="value" type="password" autoComplete="off" required /></div><Button variant="outline">Save</Button></form></Panel>

      <Panel title="Publishing history"><DeployList id={id} list={d.data?.deployments ?? []} publishedId={d.data?.publishedId ?? null} refresh={refresh} /></Panel>

      {!app && <Panel title="Form messages" text="Messages sent through forms on your published website.">{f.data?.submissions.length ? <ul className="divide-y">{f.data.submissions.map((m) => <li key={m.id} className="py-3 text-sm"><div className="flex justify-between gap-3"><span className="font-medium capitalize">{m.form}</span><span className="text-muted-foreground">{when(m.createdAt)} · <button className="underline" onClick={() => confirm("Delete this message?") && act(`/forms/${m.id}`, "DELETE")}>Delete</button></span></div><dl className="mt-1 grid gap-x-3 sm:grid-cols-[8rem_1fr]">{Object.entries(m.data).map(([k, v]) => <div key={k} className="contents"><dt className="text-muted-foreground">{k}</dt><dd className="break-words whitespace-pre-wrap">{v}</dd></div>)}</dl></li>)}</ul> : <p className="text-sm text-muted-foreground">No messages yet.</p>}</Panel>}

      {own && <Panel title="Collaborators" text="Editors can change and publish the project. Viewers can only look.">
        {s.data.members.length > 0 && <ul className="mb-4 divide-y">{s.data.members.map((m) => <li key={m.id} className="flex items-center gap-3 py-2 text-sm"><span className="flex-1">{m.name} <span className="text-muted-foreground">{m.email}</span></span><span>{m.role === "EDITOR" ? "Editor" : "Viewer"}</span><button className="underline" onClick={() => act(`/members/${m.id}`, "DELETE", undefined, "Removed")}>Remove</button></li>)}</ul>}
        <form className="flex max-w-xl flex-wrap items-end gap-2" onSubmit={form("/members", "POST", "Collaborator added")}><div className="grid flex-1 gap-2"><Label htmlFor="email">Email of an existing account</Label><Input id="email" name="email" type="email" required /></div><select name="role" aria-label="Role" className="h-9 rounded-md border border-input bg-transparent px-3 text-sm"><option value="EDITOR">Editor</option><option value="VIEWER">Viewer</option></select><Button variant="outline">Add</Button></form></Panel>}

      {own && <Panel title="Delete project" text="Deletes the files, history, sandbox and preview database. This cannot be undone."><Button variant="destructive" onClick={async () => { if (prompt(`Type the project name to delete it: ${p.data!.project.name}`) === p.data!.project.name && (await attempt(() => api(base, "DELETE"), "Project deleted"))) router.push("/dashboard"); }}>Delete project</Button></Panel>}
    </div> : <p className="text-muted-foreground">Loading…</p>}</Shell>
  );
}
