"use client";
import { Panel, Shell } from "@/components/shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { api, attempt, useApi, when } from "@/lib/client";

export type Ticket = { id: string; subject: string; status: string; updatedAt: string; user?: { email: string; name: string }; messages: { id: string; staff: boolean; body: string; createdAt: string }[] };
export function Thread({ t, staff }: { t: Ticket; staff?: boolean }) {
  return <ol className="grid gap-3">{t.messages.map((m) => <li key={m.id} className={`rounded-lg p-3 text-sm ${m.staff ? "bg-accent" : "bg-muted"}`}><p className="mb-1 text-xs text-muted-foreground">{m.staff ? "Support team" : staff ? t.user?.email : "You"} · {when(m.createdAt)}</p><p className="whitespace-pre-wrap">{m.body}</p></li>)}</ol>;
}
export default function Support() {
  const { data, mutate } = useApi<{ tickets: Ticket[] }>("/tickets");
  const send = (path: string, ok: string) => (e: React.FormEvent<HTMLFormElement>) => { e.preventDefault(); const f = e.currentTarget; void attempt(() => api(path, "POST", Object.fromEntries(new FormData(f))), ok).then((done) => { if (done) { f.reset(); void mutate(); } }); };
  return (
    <Shell title="Support">{() => <div className="grid gap-6">
      <Panel title="Ask for help" text="Tell us what you were doing and what happened. Do not include passwords or keys."><form className="grid max-w-xl gap-4" onSubmit={send("/tickets", "Sent. Replies appear on this page.")}><div className="grid gap-2"><Label htmlFor="subject">Subject</Label><Input id="subject" name="subject" required minLength={3} maxLength={150} /></div><div className="grid gap-2"><Label htmlFor="message">Message</Label><Textarea id="message" name="message" required minLength={5} rows={5} /></div><Button className="justify-self-start">Send</Button></form></Panel>
      {data?.tickets.map((t) => <Panel key={t.id}><div className="mb-3 flex items-center justify-between gap-3"><h2 className="font-semibold">{t.subject}</h2><Badge variant="secondary" className="capitalize">{t.status}</Badge></div><Thread t={t} /><form className="mt-3 flex gap-2" onSubmit={send(`/tickets/${t.id}`, "Reply sent")}><Input name="message" aria-label="Reply" required placeholder="Write a reply" /><Button variant="outline">Reply</Button></form></Panel>)}
    </div>}</Shell>
  );
}
