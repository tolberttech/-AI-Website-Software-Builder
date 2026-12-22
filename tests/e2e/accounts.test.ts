import { afterAll, beforeAll, describe, expect, it } from "vitest";
import Stripe from "stripe";
import { KEYS, sign } from "../support/mock";
import { APP, mock, newUser, pool, sql, User } from "../support/client";

afterAll(() => pool.end());
const site = async (u: User, template?: string) => (await u.ok("POST", "/projects", { name: "Site", kind: "WEBSITE", template })).id as string;

describe("sign-in", () => {
  it("registers, signs out, rejects a wrong password and signs in", async () => {
    const u = await newUser(); await u.ok("POST", "/auth/logout"); expect((await u.ok("GET", "/me")).user).toBeNull();
    expect((await u.call("POST", "/auth/login", { email: u.email, password: "not the password" })).status).toBe(401);
    await u.ok("POST", "/auth/login", { email: u.email.toUpperCase(), password: "long enough password" }); expect((await u.ok("GET", "/me")).user.email).toBe(u.email);
  });
  it("uses HttpOnly cookies and never returns password data", async () => {
    const u = await newUser(), r = await u.call("POST", "/auth/login", { email: u.email, password: "long enough password" });
    expect(r.headers.getSetCookie()[0]).toMatch(/HttpOnly/i); expect(r.headers.getSetCookie()[0]).toMatch(/SameSite=Lax/i); expect(JSON.stringify(await u.ok("GET", "/me"))).not.toMatch(/scrypt|passwordHash/);
  });
  it("blocks writes from other websites", async () => { const u = await newUser(); expect((await u.call("POST", "/projects", { name: "x", kind: "WEBSITE" }, "https://evil.example")).status).toBe(403); expect((await u.call("POST", "/projects", { name: "x", kind: "WEBSITE" }, "null")).status).toBe(403); });
  it("limits password guessing", async () => { const u = await newUser(); let last = 0; for (let i = 0; i < 12; i++) last = (await u.call("POST", "/auth/login", { email: u.email, password: "guess" })).status; expect(last).toBe(429); });
  it("needs a confirmed email to use the AI", async () => { const u = await newUser("free", false), id = await site(u); expect((await u.call("POST", `/projects/${id}/runs`, { prompt: "Make it blue" })).data.code).toBe("verify"); });
  it("gives the admin role only after that address is confirmed", async () => {
    const u = new User("admin@example.com"); await u.ok("POST", "/auth/register", { name: "A", email: u.email, password: "long enough password" });
    expect((await u.ok("GET", "/me")).user.role).toBe("USER"); expect((await u.call("GET", "/admin/overview")).status).toBe(404);
  });
});

describe("one user cannot reach another user's project", () => {
  let owner: User, other: User, id: string;
  beforeAll(async () => { [owner, other] = await Promise.all([newUser("business"), newUser("business")]); id = await site(owner, "ngo"); await owner.ok("PUT", `/projects/${id}/env`, { key: "SECRET_KEY", value: "top-secret-value" }); });
  it.each([["GET", ""], ["GET", "/file?path=index.html"], ["PUT", "/file", { path: "index.html", text: "x", baseHash: null }], ["DELETE", "/file?path=index.html"], ["GET", "/download"], ["GET", "/settings"], ["GET", "/messages"], ["GET", "/events"], ["GET", "/versions"], ["GET", "/forms"], ["GET", "/deployments"], ["POST", "/runs", { prompt: "hello" }], ["POST", "/deployments", { provider: "platform" }], ["POST", "/build"], ["PUT", "/env", { key: "A", value: "b" }], ["POST", "/undo"], ["POST", "/duplicate"], ["DELETE", ""], ["PATCH", "", { name: "mine" }]] as [string, string, object?][])("%s %s", async (method, path, data) => {
    expect((await other.call(method, `/projects/${id}${path}`, data)).status).toBe(404); expect((await new User("").call(method, `/projects/${id}${path}`, data)).status).toBe(401);
  });
  it("never returns stored secrets, even to the owner, and encrypts them at rest", async () => {
    expect(JSON.stringify(await owner.ok("GET", `/projects/${id}/settings`))).not.toContain("top-secret-value"); expect((await sql('SELECT value FROM "EnvVar" WHERE "projectId" = $1', [id]))[0].value).not.toContain("top-secret");
  });
  it("respects viewer and editor roles", async () => {
    await owner.ok("POST", `/projects/${id}/members`, { email: other.email, role: "VIEWER" });
    expect((await other.ok("GET", `/projects/${id}`)).access).toBe("view"); expect((await other.call("PUT", `/projects/${id}/env`, { key: "A", value: "b" })).status).toBe(403); expect((await other.call("GET", `/projects/${id}/settings`)).status).toBe(403);
    await owner.ok("POST", `/projects/${id}/members`, { email: other.email, role: "EDITOR" }); await other.ok("PUT", `/projects/${id}/env`, { key: "A", value: "b" }); expect((await other.call("DELETE", `/projects/${id}`)).status).toBe(403);
    await owner.ok("DELETE", `/projects/${id}/members/${other.id}`); expect((await other.call("GET", `/projects/${id}`)).status).toBe(404);
  });
});

describe("plan limits", () => {
  it("enforces the free plan", async () => {
    const u = await newUser(), id = await site(u, "ngo"); await site(u);
    for (const [m, p, d] of [["POST", "/projects", { name: "third", kind: "WEBSITE" }], ["POST", "/projects", { name: "app", kind: "APP" }], ["GET", `/projects/${id}/download`], ["PUT", `/projects/${id}/integrations/stripe`, { values: { STRIPE_SECRET_KEY: "x" } }], ["POST", `/projects/${id}/deployments`, { provider: "github" }], ["POST", `/projects/${id}/deployments`, { provider: "vercel" }], ["POST", `/projects/${id}/domains`, { hostname: "www.example.com" }], ["POST", `/projects/${id}/members`, { email: "a@example.com", role: "VIEWER" }]] as [string, string, object?][]) {
      const r = await u.call(m, p, d); expect([p, r.status, r.data.code]).toEqual([p, 402, "upgrade"]);
    }
  });
  it("stops the AI when credits run out", async () => {
    const u = await newUser(), id = await site(u, "ngo");
    await sql(`INSERT INTO "UsageEvent" ("userId", agent, provider, "modelId", "inputTokens", "outputTokens", "costUsd", credits, "latencyMs") VALUES ($1, 'x', 'x', 'x', 0, 0, 0.5, 50, 1)`, [u.id]);
    const r = await u.call("POST", `/projects/${id}/runs`, { prompt: "Make it blue" }); expect([r.status, r.data.code]).toEqual([402, "credits"]);
  });
  it("returns an expired plan to Free after the grace period", async () => { const u = await newUser("pro"); await sql(`UPDATE "Subscription" SET "currentPeriodEnd" = now() - interval '4 days' WHERE "userId" = $1`, [u.id]); expect((await u.ok("GET", "/billing")).planId).toBe("free"); });
});

describe("payments", () => {
  const start = async (u: User, provider: string) => {
    const price = (await u.ok("GET", "/plans")).plans.find((p: { id: string }) => p.id === "starter").prices.find((p: { interval: string }) => p.interval === "MONTH");
    const { url } = await u.ok("POST", "/billing/checkout", { priceId: price.id, provider }); return url.split("/").pop() as string;
  };
  const hook = (provider: string, body: string, headers: Record<string, string>) => fetch(`http://127.0.0.1:3210/api/webhooks/${provider}`, { method: "POST", body, headers });
  it("Paystack: a redirect does nothing until the payment is verified, and is counted once", async () => {
    const u = await newUser(), reference = await start(u, "paystack");
    expect((await u.ok("POST", "/billing/confirm", { reference })).status).toBe("PENDING"); expect((await u.ok("GET", "/billing")).planId).toBe("free");
    await mock("/_pay", { reference, status: "success" }); const body = JSON.stringify({ event: "charge.success", data: { reference } });
    expect((await hook("paystack", body, { "x-paystack-signature": "forged" })).status).toBe(400); expect((await u.ok("GET", "/billing")).planId).toBe("free");
    for (let i = 0; i < 2; i++) expect((await hook("paystack", body, { "x-paystack-signature": sign(KEYS.paystack, body) })).status).toBe(200);
    const b = await u.ok("GET", "/billing"); expect(b.planId).toBe("starter"); expect(b.payments).toHaveLength(1); expect(new Date(b.subscription.currentPeriodEnd).getTime()).toBeLessThan(Date.now() + 32 * 86400_000);
  });
  it("refuses an underpayment", async () => { const u = await newUser(), reference = await start(u, "paystack"); await mock("/_pay", { reference, status: "success", paid: 100 }); await u.ok("POST", "/billing/confirm", { reference }); expect((await u.ok("GET", "/billing")).planId).toBe("free"); });
  it("Flutterwave: verifies amount and sender", async () => {
    const u = await newUser(), reference = await start(u, "flutterwave"); expect((await mock("/_payments"))[reference].amount).toBe(15);
    await mock("/_pay", { reference, status: "successful" }); const body = JSON.stringify({ data: { tx_ref: reference } });
    expect((await hook("flutterwave", body, { "verif-hash": "bad" })).status).toBe(400); await hook("flutterwave", body, { "verif-hash": KEYS.flwHash }); expect((await u.ok("GET", "/billing")).planId).toBe("starter");
  });
  it("does not let one user confirm another user's payment", async () => { const [a, b] = await Promise.all([newUser(), newUser()]); expect((await b.call("POST", "/billing/confirm", { reference: await start(a, "paystack") })).status).toBe(404); });
  it("Stripe: rejects unsigned events and accepts signed ones", async () => {
    const body = JSON.stringify({ id: "evt_1", object: "event", type: "ping", data: { object: {} } }); expect((await hook("stripe", body, { "stripe-signature": "t=1,v1=bad" })).status).toBe(400);
    expect((await hook("stripe", body, { "stripe-signature": Stripe.webhooks.generateTestHeaderString({ payload: body, secret: KEYS.stripeHook }) })).status).toBe(200);
  });
  it("shows local prices only to that country", async () => {
    await sql(`INSERT INTO "PlanPrice" (id, "planId", country, currency, interval, amount) VALUES ('ng1', 'business', 'NG', 'NGN', 'MONTH', 9900000) ON CONFLICT DO NOTHING`);
    const u = await newUser(), cur = async () => (await u.ok("GET", "/plans")).plans.find((p: { id: string }) => p.id === "business").prices.filter((p: { interval: string }) => p.interval === "MONTH").map((p: { currency: string }) => p.currency);
    expect(await cur()).toEqual(["USD"]); await u.ok("PATCH", "/me", { name: "T", country: "NG" }); expect(await cur()).toEqual(["NGN"]);
  });
});

describe("administration", () => {
  it("hides admin routes from users and limits what each role can do", async () => {
    const [u, support, admin, boss, target] = await Promise.all([newUser(), newUser(), newUser(), newUser(), newUser()]);
    for (const [x, role] of [[support, "SUPPORT"], [admin, "ADMIN"], [boss, "SUPER_ADMIN"]] as [User, string][]) await sql(`UPDATE "User" SET role = $2::"Role" WHERE id = $1`, [x.id, role]);
    for (const p of ["overview", "users", "projects", "plans", "models", "payments", "errors", "audit", "settings", "tickets"]) { expect((await u.call("GET", `/admin/${p}`)).status).toBe(404); expect((await boss.call("GET", `/admin/${p}`)).status).toBe(200); }
    expect((await support.call("GET", "/admin/users")).status).toBe(200); expect((await support.call("PATCH", `/admin/users/${target.id}`, { suspend: "spam" })).status).toBe(404);
    expect((await admin.call("PATCH", `/admin/users/${target.id}`, { role: "ADMIN" })).status).toBe(403); expect((await admin.call("PATCH", `/admin/users/${boss.id}`, { suspend: "coup" })).status).toBe(403);
    await admin.ok("PATCH", `/admin/users/${target.id}`, { suspend: "Sent spam" }); expect((await target.ok("GET", "/me")).user).toBeNull(); expect((await target.call("POST", "/auth/login", { email: target.email, password: "long enough password" })).status).toBe(403);
    expect((await boss.ok("GET", "/admin/audit")).logs.some((l: { action: string; target: string }) => l.action === "user.update" && l.target === target.id)).toBe(true);
  });
});
it("pages send security headers", async () => { const r = await fetch(APP.replace("localhost", "127.0.0.1") + "/login"); expect(r.headers.get("content-security-policy")).toContain("frame-src http://*.preview.localhost:4210"); expect(r.headers.get("x-content-type-options")).toBe("nosniff"); });
