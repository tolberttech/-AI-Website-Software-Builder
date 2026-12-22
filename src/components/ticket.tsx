import { when } from "@/lib/client";

export type Ticket = { id: string; subject: string; status: string; updatedAt: string; user?: { email: string; name: string }; messages: { id: string; staff: boolean; body: string; createdAt: string }[] };
export function Thread({ t, staff }: { t: Ticket; staff?: boolean }) {
  return <ol className="grid gap-3">{t.messages.map((m) => <li key={m.id} className={`rounded-lg p-3 text-sm ${m.staff ? "bg-accent" : "bg-muted"}`}><p className="mb-1 text-xs text-muted-foreground">{m.staff ? "Support team" : staff ? t.user?.email : "You"} · {when(m.createdAt)}</p><p className="whitespace-pre-wrap">{m.body}</p></li>)}</ol>;
}
