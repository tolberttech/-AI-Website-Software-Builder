"use client";
import { CreditCard, FolderOpen, LifeBuoy, LogOut, Shield, User } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { cn } from "cn";
import { Brand, Weave } from "@/components/brand";
import { Button } from "@/components/ui/button";
import { api, attempt, num, useApi } from "@/lib/client";

export type Me = { user: { id: string; name: string; email: string; role: string; verified: boolean; country: string | null; hasPassword: boolean } | null; plan: { id: string; name: string; bonusCredits: number; limits: Record<string, number> }; usage: { credits: number; builds: number; projects: number } };

/** The signed-in user, or a redirect to the sign-in page. */
export function useMe() {
  const r = useApi<Me>("/me"), router = useRouter();
  useEffect(() => { if (r.data && !r.data.user) router.replace("/login"); }, [r.data, router]);
  return { me: r.data?.user ? (r.data as Me & { user: NonNullable<Me["user"]> }) : null, mutate: r.mutate };
}
export function VerifyNotice({ me }: { me: Me }) {
  if (!me.user || me.user.verified) return null;
  return <div className="flex flex-wrap items-center gap-3 border-b bg-gold/20 px-5 py-2.5 text-sm" role="status">Confirm your email address to use the AI. We sent a link to {me.user.email}.<Button size="sm" variant="outline" onClick={() => attempt(() => api("/auth/resend", "POST"), "A new link is on its way")}>Send again</Button></div>;
}

export function Shell({ title, action, children }: { title: string; action?: React.ReactNode; children: (me: NonNullable<ReturnType<typeof useMe>["me"]>, mutate: () => void) => React.ReactNode }) {
  const { me, mutate } = useMe(), path = usePathname(), router = useRouter();
  if (!me) return <div className="p-10 text-muted-foreground">Loading…</div>;
  const nav = [["/dashboard", "Projects", FolderOpen], ["/billing", "Plan and usage", CreditCard], ["/account", "Account", User], ["/support", "Support", LifeBuoy], ...(me.user.role !== "USER" ? [["/admin", "Admin", Shield] as const] : [])] as const;
  const total = me.plan.limits.credits + me.plan.bonusCredits, used = Math.min(100, (me.usage.credits / Math.max(1, total)) * 100);
  return (
    <div className="grid min-h-dvh grid-cols-1 content-start md:grid-cols-[15rem_minmax(0,1fr)] md:content-stretch">
      <aside className="flex min-w-0 flex-col border-b bg-card md:sticky md:top-0 md:h-dvh md:border-r md:border-b-0">
        <Weave />
        <div className="p-5"><Brand href="/dashboard" /></div>
        <nav aria-label="Main" className="flex gap-1 overflow-x-auto px-3 pb-3 md:grid">{nav.map(([href, label, Icon]) => <Link key={href} href={href} aria-current={path === href ? "page" : undefined} className={cn("flex items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium whitespace-nowrap hover:bg-muted", path === href && "bg-accent text-accent-foreground")}><Icon className="size-4" aria-hidden />{label}</Link>)}</nav>
        <div className="mt-auto hidden p-5 md:block">
          <p className="flex justify-between text-sm"><span className="font-medium">AI credits</span><span className="tabular-nums">{num(me.usage.credits)} / {num(total)}</span></p>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full bg-primary" style={{ width: `${used}%` }} /></div>
          <p className="mt-2 text-xs text-muted-foreground">{me.plan.name} plan. Resets on the 1st.</p>
          <Button variant="ghost" size="sm" className="mt-3 -ml-3" onClick={() => api("/auth/logout", "POST").then(() => router.push("/login"))}><LogOut />Sign out</Button>
        </div>
      </aside>
      <div className="min-w-0">
        <VerifyNotice me={me} />
        <main className="mx-auto max-w-6xl p-5 sm:p-8">
          <div className="mb-7 flex flex-wrap items-center justify-between gap-3"><h1 className="text-2xl font-bold tracking-tight">{title}</h1>{action}</div>
          {children(me, mutate)}
        </main>
      </div>
    </div>
  );
}
export const Panel = ({ title, text, children, className }: { title?: string; text?: string; children: React.ReactNode; className?: string }) => <section className={cn("rounded-xl border bg-card p-5 sm:p-6", className)}>{title && <h2 className="text-lg font-semibold">{title}</h2>}{text && <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{text}</p>}<div className={title ? "mt-4" : ""}>{children}</div></section>;
