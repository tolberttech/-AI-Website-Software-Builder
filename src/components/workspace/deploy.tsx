"use client";
import Link from "next/link";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { api, attempt, useApi, when } from "@/lib/client";
import type { Workspace } from "./use-project";

export type Deployment = { id: string; provider: string; status: string; url: string | null; error: string | null; log: string; createdAt: string; versionId: string };
export const HOST: Record<string, string> = { platform: "Our subdomain", netlify: "Netlify", vercel: "Vercel", github: "GitHub" };
const STATUS: Record<string, string> = { QUEUED: "Waiting", RUNNING: "In progress", LIVE: "Live", FAILED: "Failed" };

export function DeployList({ id, list, publishedId, refresh, canEdit = true }: { id: string; list: Deployment[]; publishedId: string | null; refresh: () => void; canEdit?: boolean }) {
  if (!list.length) return <p className="text-sm text-muted-foreground">Nothing published yet.</p>;
  return <ul className="divide-y">{list.map((d) => <li key={d.id} className="py-3 text-sm">
    <div className="flex flex-wrap items-center gap-2"><span className="font-medium">{HOST[d.provider]}</span><Badge variant={d.status === "FAILED" ? "destructive" : "secondary"}>{d.status === "LIVE" && d.provider === "github" ? "Pushed" : d.status === "LIVE" && d.provider === "platform" && d.versionId !== publishedId ? "Replaced" : STATUS[d.status]}</Badge><span className="text-muted-foreground">{when(d.createdAt)}</span><span className="flex-1" />
      {d.status === "LIVE" && d.url && <a className="font-medium text-primary underline" href={d.url} target="_blank" rel="noreferrer">Open</a>}
      {canEdit && ["LIVE", "FAILED"].includes(d.status) && <button className="underline" onClick={() => attempt(() => api(`/projects/${id}/deployments`, "POST", { provider: d.provider, versionId: d.versionId })).then(refresh)}>{d.status === "FAILED" ? "Try again" : "Publish this version again"}</button>}</div>
    {d.error && <p className="mt-1 text-destructive">{d.error}</p>}
    {d.log && <details className="mt-1"><summary className="cursor-pointer text-xs text-muted-foreground">Log</summary><pre className="mt-1 max-h-48 overflow-auto rounded bg-muted p-2 font-mono text-xs whitespace-pre-wrap">{d.log}</pre></details>}</li>)}</ul>;
}

export function DeployDialog({ id, ws, open, setOpen }: { id: string; ws: Workspace; open: boolean; setOpen: (o: boolean) => void }) {
  const p = ws.data?.project, app = p?.runtime !== "STATIC", { data, mutate } = useApi<{ deployments: Deployment[]; publishedId: string | null; connections: string[] }>(open ? `/projects/${id}/deployments` : null), [busy, setBusy] = useState(false);
  const active = data?.deployments.some((d) => ["QUEUED", "RUNNING"].includes(d.status));
  if (active) setTimeout(() => void mutate(), 1500);
  const go = async (provider: string) => { setBusy(true); await attempt(() => api(`/projects/${id}/deployments`, "POST", { provider })); await mutate(); await ws.refresh(); setBusy(false); };
  const options = [
    ...(app ? [] : [{ id: "platform", text: p?.siteUrl ? `Update ${new URL(p.siteUrl).host}` : "Free address, live in seconds" }]),
    { id: "vercel", text: app ? "Host the application. It needs its own PostgreSQL database." : "Deploy to your Vercel account" },
    ...(app ? [] : [{ id: "netlify", text: "Deploy to your Netlify account" }]),
    { id: "github", text: "Push the source to a private repository" },
  ];
  return (
    <Dialog open={open} onOpenChange={setOpen}><DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
      <DialogHeader><DialogTitle>Publish</DialogTitle><DialogDescription>{app ? "Only a build that passed its checks can be deployed." : "Your website is checked for broken links and errors first."}</DialogDescription></DialogHeader>
      <ul className="grid gap-2">{options.map((o) => { const ready = o.id === "platform" || data?.connections.includes(o.id); return <li key={o.id} className="flex items-center gap-3 rounded-lg border p-3"><div className="flex-1"><p className="font-medium">{HOST[o.id]}</p><p className="text-sm text-muted-foreground">{o.text}</p></div>{ready ? <Button size="sm" disabled={busy || active} onClick={() => go(o.id)}>{o.id === "github" ? "Push" : "Publish"}</Button> : <Button size="sm" variant="outline" asChild><Link href="/account">Connect</Link></Button>}</li>; })}</ul>
      <h3 className="mt-2 font-semibold">Recent</h3>{data && <DeployList id={id} list={data.deployments.slice(0, 5)} publishedId={data.publishedId} refresh={() => void mutate()} />}
    </DialogContent></Dialog>
  );
}
