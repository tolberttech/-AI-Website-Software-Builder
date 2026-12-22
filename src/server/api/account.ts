import { randomBytes } from "node:crypto";
import { z } from "zod";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { encrypt, hashPassword, verifyPassword } from "@/lib/crypto";
import { COOKIE, cookie, issueToken, promoteIfAdmin, readCookie, startSession, useToken } from "../auth";
import { checkout, confirm, providersFor, stripe, webhook } from "../billing/payments";
import { entitlement, monthStart, usage } from "../billing/plans";
import { sendEmail } from "../email";
import { ApiError } from "../errors";
import { audit } from "../log";
import { sha256 } from "@/lib/crypto";
import { authed, body, bytes, limit, route, WithHeaders } from "./router";

const email = z.email("Enter a valid email address").max(200).transform((e) => e.toLowerCase());
const password = z.string().min(10, "Use at least 10 characters").max(200);
const sendVerify = async (u: { id: string; email: string }) => sendEmail(u.email, "Confirm your email address", `Confirm your email address to finish setting up AI Builder Africa:\n\n${env.appUrl}/verify?token=${await issueToken(u.id, "verify", 48)}\n\nIf you did not create this account, ignore this message.`);

route("POST /auth/register", async (c) => {
  const b = await body(c, z.object({ name: z.string().trim().min(1, "Enter your name").max(100), email, password }));
  await limit(`register:${c.ip}`, c.ip === "direct" ? 200 : 10, 3600);
  if (await db.user.findUnique({ where: { email: b.email } })) throw new ApiError(409, "An account with this email already exists. Sign in instead.");
  const u = await db.user.create({ data: { name: b.name, email: b.email, passwordHash: await hashPassword(b.password) } });
  await sendVerify(u).catch((e) => console.error("email failed", e));
  return new WithHeaders({ ok: true }, { "set-cookie": await startSession(u.id, c.req.headers.get("user-agent")) });
});
route("POST /auth/login", async (c) => {
  const b = await body(c, z.object({ email, password: z.string().max(200) }));
  await limit(`login:${b.email}`, 10, 900);
  if (c.ip !== "direct") await limit(`login-ip:${c.ip}`, 100, 900);
  const u = await db.user.findUnique({ where: { email: b.email } });
  if (!(await verifyPassword(b.password, u?.passwordHash)) || !u) throw new ApiError(401, "Email or password is incorrect");
  if (u.suspendedAt) throw new ApiError(403, "This account is suspended. Contact support.");
  return new WithHeaders({ ok: true }, { "set-cookie": await startSession(u.id, c.req.headers.get("user-agent")) });
});
route("POST /auth/logout", async (c) => {
  const t = readCookie(c.req.headers.get("cookie"), COOKIE);
  if (t) await db.session.deleteMany({ where: { id: sha256(t) } });
  return new WithHeaders({ ok: true }, { "set-cookie": cookie(COOKIE, "", 0) });
});
route("POST /auth/verify", async (c) => {
  const id = await useToken((await body(c, z.object({ token: z.string().max(100) }))).token, "verify");
  await promoteIfAdmin(await db.user.update({ where: { id }, data: { emailVerified: new Date() } }));
});
authed("POST /auth/resend", async (c) => { await limit(`resend:${c.user.id}`, 3, 3600); if (!c.user.emailVerified) await sendVerify(c.user); });
route("POST /auth/forgot", async (c) => {
  const b = await body(c, z.object({ email }));
  await limit(`forgot:${b.email}`, 3, 3600);
  const u = await db.user.findUnique({ where: { email: b.email } });
  if (u) await sendEmail(u.email, "Reset your password", `Set a new password for AI Builder Africa:\n\n${env.appUrl}/reset?token=${await issueToken(u.id, "reset", 1)}\n\nThe link works for one hour. If you did not ask for this, ignore this message.`).catch((e) => console.error("email failed", e));
});
route("POST /auth/reset", async (c) => {
  const b = await body(c, z.object({ token: z.string().max(100), password }));
  const id = await useToken(b.token, "reset");
  const u = await db.user.update({ where: { id }, data: { passwordHash: await hashPassword(b.password), emailVerified: new Date() } });
  await promoteIfAdmin(u);
  await db.session.deleteMany({ where: { userId: id } });
});

route("GET /auth/google", async () => {
  if (!env.google.id) throw new ApiError(404, "Google sign-in is not configured");
  const state = randomBytes(24).toString("base64url");
  const q = new URLSearchParams({ client_id: env.google.id, redirect_uri: `${env.appUrl}/api/auth/google/callback`, response_type: "code", scope: "openid email profile", state });
  return new Response(null, { status: 302, headers: { location: `https://accounts.google.com/o/oauth2/v2/auth?${q}`, "set-cookie": cookie("aib_oauth", state, 600) } });
});
route("GET /auth/google/callback", async (c) => {
  const to = (path: string, set?: string) => new Response(null, { status: 302, headers: { location: `${env.appUrl}${path}`, ...(set ? { "set-cookie": set } : {}) } });
  const state = readCookie(c.req.headers.get("cookie"), "aib_oauth"), code = c.url.searchParams.get("code");
  if (!state || state !== c.url.searchParams.get("state") || !code) return to("/login?error=google");
  const t = await fetch("https://oauth2.googleapis.com/token", { method: "POST", body: new URLSearchParams({ code, client_id: env.google.id, client_secret: env.google.secret, redirect_uri: `${env.appUrl}/api/auth/google/callback`, grant_type: "authorization_code" }) });
  if (!t.ok) return to("/login?error=google");
  const { access_token } = (await t.json()) as { access_token: string };
  const p = (await (await fetch("https://openidconnect.googleapis.com/v1/userinfo", { headers: { authorization: `Bearer ${access_token}` } })).json()) as { sub: string; email: string; email_verified: boolean; name?: string };
  if (!p.email_verified || !p.sub) return to("/login?error=google");
  let u = await db.user.findUnique({ where: { googleId: p.sub } });
  if (!u) {
    const mail = p.email.toLowerCase(), old = await db.user.findUnique({ where: { email: mail } });
    // An unverified account may have been made by someone else with this address, so its password and sessions are removed.
    if (old && !old.emailVerified) await db.session.deleteMany({ where: { userId: old.id } });
    u = old ? await db.user.update({ where: { id: old.id }, data: { googleId: p.sub, emailVerified: old.emailVerified ?? new Date(), ...(old.emailVerified ? {} : { passwordHash: null }) } })
      : await db.user.create({ data: { email: mail, name: p.name?.slice(0, 100) || mail.split("@")[0], googleId: p.sub, emailVerified: new Date() } });
    await promoteIfAdmin(u);
  }
  if (u.suspendedAt) return to("/login?error=suspended");
  return to("/dashboard", await startSession(u.id, c.req.headers.get("user-agent")));
});

route("GET /config", async () => ({ google: !!env.google.id }));
route("GET /me", async (c) => {
  if (!c.user) return { user: null };
  const [e, u] = await Promise.all([entitlement(c.user.id), usage(c.user.id)]);
  const { id, name, email, role, emailVerified, country } = c.user;
  return { user: { id, name, email, role, verified: !!emailVerified, country, hasPassword: !!c.user.passwordHash }, plan: { id: e.planId, name: e.planName, limits: e.limits, bonusCredits: e.bonusCredits }, usage: u };
});
authed("PATCH /me", async (c) => { const b = await body(c, z.object({ name: z.string().trim().min(1).max(100), country: z.string().regex(/^[A-Z]{2}$/).nullable() })); await db.user.update({ where: { id: c.user.id }, data: b }); });
authed("POST /me/password", async (c) => {
  const b = await body(c, z.object({ current: z.string().max(200).default(""), password }));
  await limit(`pw:${c.user.id}`, 10, 900);
  if (c.user.passwordHash && !(await verifyPassword(b.current, c.user.passwordHash))) throw new ApiError(400, "Your current password is incorrect");
  await db.user.update({ where: { id: c.user.id }, data: { passwordHash: await hashPassword(b.password) } });
  const t = readCookie(c.req.headers.get("cookie"), COOKIE)!;
  await db.session.deleteMany({ where: { userId: c.user.id, id: { not: sha256(t) } } });
});

const CONNECT = z.enum(["github", "netlify", "vercel"]);
const WHO: Record<string, [string, (d: Record<string, any>) => string]> = { // eslint-disable-line @typescript-eslint/no-explicit-any
  github: [`${process.env.GITHUB_API ?? "https://api.github.com"}/user`, (d) => d.login], netlify: [`${process.env.NETLIFY_API ?? "https://api.netlify.com/api/v1"}/user`, (d) => d.email], vercel: [`${process.env.VERCEL_API ?? "https://api.vercel.com"}/v2/user`, (d) => d.user?.username],
};
authed("GET /connections", async (c) => ({ connections: (await db.connection.findMany({ where: { userId: c.user.id } })).map((x) => ({ provider: x.provider, ...(x.meta as object) })) }));
authed("PUT /connections/:provider", async (c) => {
  const provider = CONNECT.parse(c.params.provider), { token } = await body(c, z.object({ token: z.string().trim().min(10).max(500) }));
  const r = await fetch(WHO[provider][0], { headers: { authorization: `Bearer ${token}`, "user-agent": "ai-builder" }, signal: AbortSignal.timeout(15_000) }).catch(() => { throw new ApiError(502, `Could not reach ${provider}`); });
  if (!r.ok) throw new ApiError(400, `${provider} did not accept this token`);
  const data = { secret: encrypt(token), meta: { account: WHO[provider][1](await r.json()) ?? "connected" } };
  await db.connection.upsert({ where: { userId_provider: { userId: c.user.id, provider } }, create: { userId: c.user.id, provider, ...data }, update: data });
});
authed("DELETE /connections/:provider", async (c) => { await db.connection.deleteMany({ where: { userId: c.user.id, provider: c.params.provider } }); });

route("GET /plans", async (c) => {
  const country = c.user?.country ?? null;
  const plans = await db.plan.findMany({ where: { active: true }, orderBy: { sort: "asc" }, include: { prices: { where: { active: true, country: { in: country ? ["*", country] : ["*"] } } } } });
  return { plans: plans.map((p) => {
    // A price for the customer's country replaces the general ones for that interval.
    const local = (i: string) => p.prices.some((x) => x.interval === i && x.country !== "*");
    return { id: p.id, name: p.name, blurb: p.blurb, highlights: p.highlights, limits: p.limits, prices: p.prices.filter((x) => x.country !== "*" || !local(x.interval)).map((x) => ({ id: x.id, currency: x.currency, interval: x.interval, amount: x.amount, providers: providersFor(x.currency) })) };
  }) };
});
authed("GET /billing", async (c) => {
  const [e, u, payments, byAgent] = await Promise.all([entitlement(c.user.id), usage(c.user.id), db.payment.findMany({ where: { userId: c.user.id, status: { not: "PENDING" } }, orderBy: { createdAt: "desc" }, take: 50 }),
    db.usageEvent.groupBy({ by: ["projectId"], where: { userId: c.user.id, createdAt: { gte: monthStart() } }, _sum: { credits: true }, _count: true })]);
  const names = new Map((await db.project.findMany({ where: { ownerId: c.user.id }, select: { id: true, name: true } })).map((p) => [p.id, p.name]));
  return { ...e, usage: u, payments, byProject: byAgent.map((x) => ({ name: names.get(x.projectId ?? "") ?? "Deleted projects", credits: x._sum.credits ?? 0, requests: x._count })).sort((a, b) => b.credits - a.credits) };
});
authed("POST /billing/checkout", async (c) => {
  const b = await body(c, z.object({ priceId: z.string(), provider: z.enum(["stripe", "paystack", "flutterwave"]) }));
  await limit(`checkout:${c.user.id}`, 10, 600);
  return { url: await checkout(c.user, b.priceId, b.provider) };
});
authed("POST /billing/confirm", async (c) => {
  const { reference } = await body(c, z.object({ reference: z.string().max(100) }));
  if (!(await db.payment.findFirst({ where: { reference, userId: c.user.id } }))) throw new ApiError(404, "Payment not found");
  await limit(`confirm:${c.user.id}`, 30, 300);
  return { status: await confirm(reference) };
});
authed("POST /billing/portal", async (c) => {
  const s = await db.subscription.findUnique({ where: { userId: c.user.id } });
  if (s?.provider !== "stripe" || !s.externalCustomer) throw new ApiError(400, "There is no card subscription to manage");
  return { url: (await stripe().billingPortal.sessions.create({ customer: s.externalCustomer, return_url: `${env.appUrl}/billing` })).url };
});
authed("POST /billing/cancel", async (c) => {
  const s = await db.subscription.findUnique({ where: { userId: c.user.id } });
  if (!s || s.status === "CANCELLED") throw new ApiError(400, "There is no active subscription");
  if (s.provider === "stripe" && s.externalId) await stripe().subscriptions.update(s.externalId, { cancel_at_period_end: true });
  await db.subscription.update({ where: { userId: c.user.id }, data: { cancelAtPeriodEnd: true } });
  await audit(c.user.id, "subscription.cancel", s.planId);
});
route("POST /webhooks/:provider", async (c) => { await webhook(c.params.provider, (await bytes(c, 1_000_000)).toString(), c.req.headers); });

authed("GET /tickets", async (c) => ({ tickets: await db.ticket.findMany({ where: { userId: c.user.id }, include: { messages: { orderBy: { createdAt: "asc" } } }, orderBy: { updatedAt: "desc" } }) }));
authed("POST /tickets", async (c) => {
  const b = await body(c, z.object({ subject: z.string().trim().min(3).max(150), message: z.string().trim().min(5).max(5000) }));
  await limit(`ticket:${c.user.id}`, 10, 3600);
  return db.ticket.create({ data: { userId: c.user.id, subject: b.subject, messages: { create: { staff: false, body: b.message } } } });
});
authed("POST /tickets/:id", async (c) => {
  const b = await body(c, z.object({ message: z.string().trim().min(1).max(5000) }));
  if (!(await db.ticket.updateMany({ where: { id: c.params.id, userId: c.user.id }, data: { status: "open" } })).count) throw new ApiError(404, "Ticket not found");
  await db.ticketMessage.create({ data: { ticketId: c.params.id, staff: false, body: b.message } });
});
