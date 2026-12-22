"use client";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { toast } from "sonner";
import { Pricing } from "@/components/pricing";
import { Panel, Shell } from "@/components/shell";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api, attempt, day, money, num, useApi } from "@/lib/client";

type B = { planId: string; planName: string; bonusCredits: number; limits: { credits: number; builds: number; projects: number }; usage: { credits: number; builds: number; projects: number; requests: number }; subscription: { provider: string | null; currentPeriodEnd: string | null; cancelAtPeriodEnd: boolean; status: string; interval: string } | null; payments: { id: string; createdAt: string; planId: string; amount: number; currency: string; status: string; provider: string; reference: string }[]; byProject: { name: string; credits: number; requests: number }[] };

export default function Page() { return <Suspense><Billing /></Suspense>; }
function Billing() {
  const { data, error, mutate } = useApi<B>("/billing"), ref = useSearchParams().get("reference"), [checking, setChecking] = useState(!!ref);
  useEffect(() => {
    if (!ref) return;
    let live = true;
    (async () => {
      for (let i = 0; i < 8 && live; i++) {
        const s = await api<{ status: string }>("/billing/confirm", "POST", { reference: ref }).then((r) => r.status, () => "PENDING");
        if (s === "PAID") { toast.success("Payment confirmed. Your plan is active."); void mutate(); break; }
        if (s === "FAILED") { toast.error("The payment did not go through. You have not been charged."); break; }
        await new Promise((r) => setTimeout(r, 2500));
        if (i === 7) toast("Your payment is still being confirmed. Your plan starts as soon as the provider tells us.");
      }
      if (live) { setChecking(false); history.replaceState(null, "", "/billing"); }
    })();
    return () => { live = false; };
  }, [ref, mutate]);
  const s = data?.subscription, paid = s && data.planId !== "free";
  return (
    <Shell title="Plan and usage">{() => <div className="grid gap-6">
      {checking && <p role="status" className="rounded-lg bg-gold/20 p-4">Confirming your payment with the provider…</p>}
      {error && <p className="text-destructive">{error.message}</p>}
      {data && <>
        <Panel title={`${data.planName} plan`} text={paid ? (s.cancelAtPeriodEnd ? `Ends on ${s.currentPeriodEnd ? day(s.currentPeriodEnd) : "the end of the period"}. You will move to the Free plan.` : !s.currentPeriodEnd ? "No end date." : s.provider === "stripe" ? `Renews on ${day(s.currentPeriodEnd)}.` : `Paid until ${day(s.currentPeriodEnd)}. Pay again before then to continue; it does not renew by itself.`) : "Usage resets on the 1st of each month."}>
          <dl className="grid gap-5 sm:grid-cols-3">{([["AI credits", data.usage.credits, data.limits.credits + data.bonusCredits], ["Builds", data.usage.builds, data.limits.builds], ["Projects", data.usage.projects, data.limits.projects]] as const).map(([l, u, m]) => <div key={l}><dt className="text-sm text-muted-foreground">{l}</dt><dd className="mt-1 font-display text-2xl font-bold tabular-nums">{num(u, 1)} <span className="font-sans text-base font-normal text-muted-foreground">of {num(m)}</span></dd><div className="mt-2 h-2 overflow-hidden rounded-full bg-muted"><div className={`h-full ${u / m > 0.9 ? "bg-clay" : "bg-primary"}`} style={{ width: `${Math.min(100, (u / Math.max(1, m)) * 100)}%` }} /></div></div>)}</dl>
          {paid && <div className="mt-6 flex gap-2">{s.provider === "stripe" && <Button variant="outline" onClick={() => attempt(async () => { location.href = (await api("/billing/portal", "POST")).url; })}>Manage subscription</Button>}{!s.cancelAtPeriodEnd && s.currentPeriodEnd && <Button variant="ghost" onClick={() => confirm("Cancel your plan? You keep it until the end of the period you paid for.") && attempt(() => api("/billing/cancel", "POST"), "Your plan will end after this period").then(() => mutate())}>Cancel plan</Button>}</div>}
        </Panel>
        {data.byProject.length > 0 && <Panel title="AI credits by project this month"><Table><TableHeader><TableRow><TableHead>Project</TableHead><TableHead className="text-right">AI requests</TableHead><TableHead className="text-right">Credits</TableHead></TableRow></TableHeader><TableBody>{data.byProject.map((p, i) => <TableRow key={i}><TableCell>{p.name}</TableCell><TableCell className="text-right tabular-nums">{num(p.requests)}</TableCell><TableCell className="text-right tabular-nums">{num(p.credits, 1)}</TableCell></TableRow>)}</TableBody></Table></Panel>}
        <section><h2 className="mb-4 text-lg font-semibold">Plans</h2><Pricing current={data.planId} /></section>
        <Panel title="Payments">{data.payments.length ? <Table><TableHeader><TableRow><TableHead>Date</TableHead><TableHead>Plan</TableHead><TableHead>Paid with</TableHead><TableHead>Reference</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Amount</TableHead></TableRow></TableHeader><TableBody>{data.payments.map((p) => <TableRow key={p.id}><TableCell>{day(p.createdAt)}</TableCell><TableCell className="capitalize">{p.planId}</TableCell><TableCell className="capitalize">{p.provider}</TableCell><TableCell className="font-mono text-xs">{p.reference}</TableCell><TableCell>{p.status === "PAID" ? "Paid" : p.status === "FAILED" ? "Failed" : "Refunded"}</TableCell><TableCell className="text-right tabular-nums">{money(p.amount, p.currency)}</TableCell></TableRow>)}</TableBody></Table> : <p className="text-muted-foreground">No payments yet.</p>}</Panel>
      </>}
    </div>}</Shell>
  );
}
