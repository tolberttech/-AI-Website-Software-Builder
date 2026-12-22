"use client";
import useSWR from "swr";
import { toast } from "sonner";

export class RequestError extends Error { constructor(message: string, public code?: string, public status?: number) { super(message); } }

// Response shapes are owned by src/server/api; pages describe the fields they use.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function api<T = any>(path: string, method = "GET", data?: unknown): Promise<T> {
  const raw = data instanceof Blob;
  let r: Response;
  try { r = await fetch(`/api${path}`, { method, headers: data && !raw ? { "content-type": "application/json" } : undefined, body: raw ? data : data === undefined ? undefined : JSON.stringify(data) }); }
  catch { throw new RequestError("Could not connect. Check your internet connection.", "offline"); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new RequestError(j.error ?? "Something went wrong. Please try again.", j.code, r.status);
  return j as T;
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const useApi = <T = any>(path: string | null) => useSWR<T, RequestError>(path, (p: string) => api<T>(p), { revalidateOnFocus: false, shouldRetryOnError: false });

export function showError(e: unknown) {
  const err = e as RequestError;
  toast.error(err.message, err.code === "upgrade" || err.code === "credits" ? { action: { label: "See plans", onClick: () => { location.href = "/billing"; } }, duration: 9000 } : undefined);
}
/** Runs an action, shows its error, and reports whether it worked. */
export async function attempt(fn: () => Promise<unknown>, success?: string) {
  try { await fn(); if (success) toast.success(success); return true; } catch (e) { showError(e); return false; }
}

export function money(amount: number, currency: string) {
  const zero = ["XOF", "XAF", "RWF", "UGX", "JPY"].includes(currency), v = zero ? amount : amount / 100;
  return new Intl.NumberFormat("en", { style: "currency", currency, maximumFractionDigits: v % 1 ? 2 : 0, minimumFractionDigits: v % 1 ? 2 : 0 }).format(v);
}
export const when = (d: string | Date) => new Date(d).toLocaleString("en", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
export const day = (d: string | Date) => new Date(d).toLocaleDateString("en", { day: "numeric", month: "short", year: "numeric" });
export const num = (n: number, digits = 0) => new Intl.NumberFormat("en", { maximumFractionDigits: digits }).format(n);
