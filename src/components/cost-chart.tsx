"use client";
import { useState } from "react";

type Day = { day: string; cost: number; requests: number };
const label = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en", { day: "numeric", month: "short", timeZone: "UTC" }), usd = (n: number) => `$${n.toFixed(2)}`;

/** Daily AI spend, one series. Hover or focus a column for its value; the table carries every number. */
export function CostChart({ data }: { data: Day[] }) {
  const [at, setAt] = useState<number | null>(null), peak = Math.max(...data.map((d) => d.cost), 0), mag = 10 ** Math.floor(Math.log10(peak || 1)), top = [1, 2, 5, 10].map((m) => m * mag).find((m) => m >= peak) ?? 1;
  const tick = (v: number) => `$${top >= 10 ? v : v.toFixed(2)}`;
  return (
    <figure>
      <div className="relative ml-14 h-48">
        {[0, 0.5, 1].map((t) => <div key={t} className="absolute inset-x-0 h-px bg-border" style={{ bottom: `${t * 100}%` }}><span className="absolute -left-14 w-12 -translate-y-1/2 text-right text-xs text-muted-foreground tabular-nums">{tick(top * t)}</span></div>)}
        <div className="absolute inset-0 flex">{data.map((d, i) => <button key={d.day} type="button" aria-label={`${label(d.day)}: ${usd(d.cost)}, ${d.requests} requests`} className="group flex h-full flex-1 items-end justify-center px-px outline-none" onMouseEnter={() => setAt(i)} onMouseLeave={() => setAt(null)} onFocus={() => setAt(i)} onBlur={() => setAt(null)}><span className="w-full max-w-6 rounded-t-[4px] bg-[#1f7a46] group-hover:opacity-75 group-focus-visible:ring-2" style={{ height: d.cost ? `max(2px, ${(d.cost / top) * 100}%)` : 0 }} /></button>)}</div>
        {at !== null && <div className="pointer-events-none absolute -top-2 z-10 -translate-x-1/2 rounded-md border bg-card px-3 py-2 text-xs whitespace-nowrap shadow-md" style={{ left: `clamp(4rem, ${((at + 0.5) / data.length) * 100}%, calc(100% - 4rem))` }}><p className="text-sm font-semibold">{usd(data[at].cost)}</p><p className="text-muted-foreground">{label(data[at].day)} · {data[at].requests} requests</p></div>}
      </div>
      <div className="mt-2 ml-14 flex justify-between text-xs text-muted-foreground"><span>{label(data[0].day)}</span><span>{label(data[Math.floor(data.length / 2)].day)}</span><span>{label(data.at(-1)!.day)}</span></div>
      <details className="mt-3 text-sm"><summary className="cursor-pointer text-muted-foreground">Show as a table</summary><table className="mt-2 w-full max-w-sm tabular-nums"><thead><tr className="text-left"><th>Day (UTC)</th><th className="text-right">Cost</th><th className="text-right">Requests</th></tr></thead><tbody>{data.map((d) => <tr key={d.day} className="border-t"><td>{label(d.day)}</td><td className="text-right">{usd(d.cost)}</td><td className="text-right">{d.requests}</td></tr>)}</tbody></table></details>
    </figure>
  );
}
