"use client";
import { Check } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { api, attempt, money, useApi } from "@/lib/client";

type Price = { id: string; currency: string; interval: "MONTH" | "YEAR"; amount: number; providers: string[] };
type Plan = { id: string; name: string; blurb: string; highlights: string[]; prices: Price[] };
const PROVIDER: Record<string, string> = { paystack: "Paystack: card, bank or mobile money", flutterwave: "Flutterwave: card, bank or mobile money", stripe: "Card, renews automatically" };

export function Pricing({ current }: { current?: string }) {
  const { data, error } = useApi<{ plans: Plan[] }>("/plans"), [interval, setInterval] = useState<"MONTH" | "YEAR">("MONTH"), [currency, setCurrency] = useState<string>(), [paying, setPaying] = useState<Price | null>(null), [busy, setBusy] = useState(false);
  if (error) return <p className="text-destructive">{error.message}</p>;
  if (!data) return <div className="h-96 animate-pulse rounded-xl bg-muted" />;
  const currencies = [...new Set(data.plans.flatMap((p) => p.prices.map((x) => x.currency)))], cur = currency ?? currencies[0];
  const pay = async (provider: string) => { setBusy(true); if (!(await attempt(async () => { location.href = (await api("/billing/checkout", "POST", { priceId: paying!.id, provider })).url; }))) setBusy(false); };
  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <div role="group" aria-label="Billing period" className="flex rounded-lg border bg-card p-1">
          {(["MONTH", "YEAR"] as const).map((i) => <button key={i} aria-pressed={interval === i} onClick={() => setInterval(i)} className="rounded-md px-4 py-1.5 text-sm font-medium aria-pressed:bg-primary aria-pressed:text-primary-foreground">{i === "MONTH" ? "Monthly" : "Yearly"}</button>)}
        </div>
        {interval === "YEAR" && <span className="text-sm text-muted-foreground">Pay for ten months, get twelve</span>}
        {currencies.length > 1 && <select aria-label="Currency" value={cur} onChange={(e) => setCurrency(e.target.value)} className="h-10 rounded-lg border bg-card px-3 text-sm">{currencies.map((c) => <option key={c}>{c}</option>)}</select>}
      </div>
      <div className="grid gap-px overflow-hidden rounded-xl border bg-border md:grid-cols-2 xl:grid-cols-5">
        {data.plans.map((p) => {
          const price = p.prices.find((x) => x.interval === interval && x.currency === cur) ?? p.prices.find((x) => x.interval === interval), mine = current === p.id;
          return (
            <section key={p.id} className="flex flex-col bg-card p-6">
              <h3 className="text-lg font-semibold">{p.name}</h3>
              <p className="mt-1 min-h-10 text-sm text-muted-foreground">{p.blurb}</p>
              <p className="mt-4 font-display text-3xl font-bold">{price ? money(price.amount, price.currency) : "Custom"}{!!price?.amount && <span className="font-sans text-sm font-normal text-muted-foreground"> / {interval === "MONTH" ? "month" : "year"}</span>}</p>
              <ul className="my-6 grid gap-2.5 text-sm">{p.highlights.map((h) => <li key={h} className="flex gap-2"><Check className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />{h}</li>)}</ul>
              <div className="mt-auto">
                {mine ? <p className="py-2 text-sm font-medium text-primary">Your current plan</p>
                  : !price ? <Button variant="outline" className="w-full" asChild><a href="/support">Contact us</a></Button>
                  : current === undefined ? <Button variant={p.id === "pro" ? "default" : "outline"} className="w-full" asChild><a href="/register">{price.amount ? `Start with ${p.name}` : "Start free"}</a></Button>
                  : price.amount > 0 && <Button variant={p.id === "pro" ? "default" : "outline"} className="w-full" onClick={() => setPaying(price)}>Choose {p.name}</Button>}
              </div>
            </section>
          );
        })}
      </div>
      <Dialog open={!!paying} onOpenChange={(o) => !o && setPaying(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>How would you like to pay?</DialogTitle><DialogDescription>{paying && `${money(paying.amount, paying.currency)} for one ${paying.interval === "MONTH" ? "month" : "year"}. You pay on the provider's secure page.`}</DialogDescription></DialogHeader>
          <div className="grid gap-2">{paying?.providers.map((p) => <Button key={p} variant="outline" size="lg" disabled={busy} onClick={() => pay(p)}>{PROVIDER[p]}</Button>)}
            {!paying?.providers.length && <p>Online payment is not available in {paying?.currency} yet. <a className="underline" href="/support">Contact us</a> and we will help.</p>}</div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
