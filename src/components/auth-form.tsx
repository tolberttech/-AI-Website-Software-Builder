"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Brand, Weave } from "@/components/brand";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, useApi } from "@/lib/client";

type Mode = "login" | "register" | "forgot" | "reset" | "verify";
const COPY: Record<Mode, { title: string; text: string; button: string }> = {
  login: { title: "Sign in", text: "Continue building.", button: "Sign in" },
  register: { title: "Create your account", text: "Free to start. No card needed.", button: "Create account" },
  forgot: { title: "Reset your password", text: "We will email you a link to set a new one.", button: "Send link" },
  reset: { title: "Set a new password", text: "You will be signed out everywhere else.", button: "Save password" },
  verify: { title: "Confirm your email", text: "One click and you are ready to build.", button: "Confirm email address" },
};
const OAUTH_ERRORS: Record<string, string> = { google: "Google sign-in did not finish. Please try again.", suspended: "This account is suspended. Contact support." };

export function AuthForm({ mode }: { mode: Mode }) {
  const c = COPY[mode], router = useRouter(), q = useSearchParams(), { data: config } = useApi<{ google: boolean }>(mode === "login" || mode === "register" ? "/config" : null);
  const [error, setError] = useState(""), [busy, setBusy] = useState(false), [done, setDone] = useState("");
  useEffect(() => { const e = q.get("error"); if (e) setError(OAUTH_ERRORS[e] ?? ""); }, [q]);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true); setError("");
    try {
      await api(`/auth/${mode}`, "POST", { ...Object.fromEntries(new FormData(e.currentTarget)), ...(q.get("token") ? { token: q.get("token") } : {}) });
      if (mode === "forgot") setDone("If an account uses that email, a link is on its way. It works for one hour.");
      else if (mode === "reset") setDone("Your password is saved. You can sign in now.");
      else router.push("/dashboard");
    } catch (x) { setError((x as Error).message); setBusy(false); }
  }
  return (
    <div className="grid min-h-dvh lg:grid-cols-[1fr_1.1fr]">
      <div className="flex flex-col p-6 sm:p-10">
        <Brand />
        <main className="m-auto w-full max-w-sm py-10">
          <h1 className="text-3xl font-bold tracking-tight">{c.title}</h1>
          <p className="mt-2 text-muted-foreground">{c.text}</p>
          {done ? <p className="mt-6 rounded-lg bg-accent p-4" role="status">{done}{mode === "reset" && <> <Link className="font-medium underline" href="/login">Sign in</Link></>}</p> : (
            <form onSubmit={submit} className="mt-8 grid gap-5">
              {config?.google && <><Button type="button" variant="outline" size="lg" asChild><a href="/api/auth/google">Continue with Google</a></Button><p className="text-center text-sm text-muted-foreground">or use your email</p></>}
              {mode === "register" && <Field label="Name" name="name" autoComplete="name" />}
              {["login", "register", "forgot"].includes(mode) && <Field label="Email" name="email" type="email" autoComplete="email" />}
              {["login", "register", "reset"].includes(mode) && <Field label={mode === "reset" ? "New password" : "Password"} name="password" type="password" autoComplete={mode === "login" ? "current-password" : "new-password"} minLength={mode === "login" ? 1 : 10} hint={mode === "login" ? undefined : "At least 10 characters"} />}
              {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
              <Button size="lg" disabled={busy}>{c.button}</Button>
            </form>
          )}
          <p className="mt-6 text-sm text-muted-foreground">
            {mode === "login" && <><Link className="underline" href="/forgot">Forgot your password?</Link><br />New here? <Link className="font-medium text-foreground underline" href="/register">Create an account</Link></>}
            {mode === "register" && <>Already registered? <Link className="font-medium text-foreground underline" href="/login">Sign in</Link></>}
            {mode === "forgot" && <Link className="underline" href="/login">Back to sign in</Link>}
          </p>
        </main>
      </div>
      <aside className="relative hidden flex-col justify-end overflow-hidden bg-night p-12 text-white lg:flex">
        <Weave className="absolute inset-x-0 top-0 h-5" />
        <blockquote className="max-w-md font-display text-3xl leading-tight font-semibold">“Build a booking system for my guest house, with rooms, guests and payments.”</blockquote>
        <p className="mt-4 max-w-md text-white/70">Write what you need, the way you would explain it to a colleague. The AI team plans it, builds it, tests it and shows you the result.</p>
      </aside>
    </div>
  );
}
function Field({ label, hint, ...p }: { label: string; hint?: string } & React.ComponentProps<"input">) {
  return <div className="grid gap-2"><Label htmlFor={p.name}>{label}</Label><Input id={p.name} required className="h-11 bg-card" aria-describedby={hint ? `${p.name}-hint` : undefined} {...p} />{hint && <p id={`${p.name}-hint`} className="text-xs text-muted-foreground">{hint}</p>}</div>;
}
