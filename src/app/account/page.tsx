"use client";
import { useState } from "react";
import { Panel, Shell } from "@/components/shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, attempt, useApi } from "@/lib/client";

const HOSTS = [
  { id: "github", name: "GitHub", help: "Create a classic personal access token with the repo scope.", url: "https://github.com/settings/tokens" },
  { id: "vercel", name: "Vercel", help: "Create a token in Account settings, Tokens.", url: "https://vercel.com/account/tokens" },
  { id: "netlify", name: "Netlify", help: "Create a personal access token in User settings, Applications.", url: "https://app.netlify.com/user/applications" },
];
const COUNTRIES = "DZ AO BJ BW BF BI CM CV CF TD KM CG CD CI DJ EG GQ ER SZ ET GA GM GH GN GW KE LS LR LY MG MW ML MR MU MA MZ NA NE NG RW ST SN SC SL SO ZA SS SD TZ TG TN UG ZM ZW AE AU BR CA CN DE ES FR GB IE IN IT JP NL PT SE US".split(" ");

export default function Account() {
  const { data, mutate } = useApi<{ connections: { provider: string; account: string }[] }>("/connections"), [open, setOpen] = useState<string | null>(null);
  const names = new Intl.DisplayNames(["en"], { type: "region" });
  return (
    <Shell title="Account">{(me, reload) => <div className="grid gap-6">
      <Panel title="Profile"><form className="grid max-w-md gap-4" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); void attempt(() => api("/me", "PATCH", { name: f.get("name"), country: f.get("country") || null }), "Saved").then(reload); }}>
        <div className="grid gap-2"><Label htmlFor="name">Name</Label><Input id="name" name="name" required maxLength={100} defaultValue={me.user.name} /></div>
        <div className="grid gap-2"><Label htmlFor="country">Country</Label><select id="country" name="country" defaultValue={me.user.country ?? ""} className="h-9 rounded-md border border-input bg-transparent px-3 text-sm"><option value="">Not set</option>{COUNTRIES.map((c) => [c, names.of(c)!] as const).sort((a, b) => a[1].localeCompare(b[1])).map(([c, n]) => <option key={c} value={c}>{n}</option>)}</select><p className="text-xs text-muted-foreground">Used to show local prices where we have them.</p></div>
        <p className="text-sm text-muted-foreground">Email: {me.user.email}</p><Button className="justify-self-start">Save</Button></form></Panel>
      <Panel title={me.user.hasPassword ? "Change password" : "Set a password"} text="Changing it signs you out on other devices."><form className="grid max-w-md gap-4" onSubmit={(e) => { e.preventDefault(); const f = e.currentTarget; void attempt(() => api("/me/password", "POST", Object.fromEntries(new FormData(f))), "Password saved").then((ok) => { if (ok) { f.reset(); reload(); } }); }}>
        {me.user.hasPassword && <div className="grid gap-2"><Label htmlFor="current">Current password</Label><Input id="current" name="current" type="password" required autoComplete="current-password" /></div>}
        <div className="grid gap-2"><Label htmlFor="password">New password</Label><Input id="password" name="password" type="password" required minLength={10} autoComplete="new-password" /></div><Button className="justify-self-start">Save password</Button></form></Panel>
      <Panel title="Connected services" text="Used to export code and deploy projects to your own accounts. Tokens are encrypted and never shown again.">
        <ul className="divide-y">{HOSTS.map((h) => { const c = data?.connections.find((x) => x.provider === h.id); return <li key={h.id} className="py-4 first:pt-0 last:pb-0"><div className="flex flex-wrap items-center gap-3"><div className="flex-1"><p className="font-medium">{h.name}</p><p className="text-sm text-muted-foreground">{c ? `Connected as ${c.account}` : "Not connected"}</p></div>
          {c ? <Button variant="outline" size="sm" onClick={() => attempt(() => api(`/connections/${h.id}`, "DELETE"), `${h.name} disconnected`).then(() => mutate())}>Disconnect</Button> : <Button size="sm" variant="outline" onClick={() => setOpen(open === h.id ? null : h.id)}>Connect</Button>}</div>
          {open === h.id && !c && <form className="mt-3 flex max-w-lg flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); void attempt(() => api(`/connections/${h.id}`, "PUT", { token: new FormData(e.currentTarget).get("token") }), `${h.name} connected`).then((ok) => { if (ok) { setOpen(null); void mutate(); } }); }}><Label htmlFor={`t-${h.id}`} className="w-full text-sm font-normal"><span>{h.help} <a className="underline" href={h.url} target="_blank" rel="noreferrer">Open {h.name}</a></span></Label><Input id={`t-${h.id}`} name="token" type="password" required autoComplete="off" placeholder="Access token" className="flex-1" /><Button>Save</Button></form>}</li>; })}</ul></Panel>
    </div>}</Shell>
  );
}
