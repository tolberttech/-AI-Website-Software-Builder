import { z } from "zod";
import { db } from "@/lib/db";
import { configuredProviders, PROVIDERS } from "../ai/router";
import { DEFAULT_CREDITS_PER_USD, monthStart, setting } from "../billing/plans";
import { ApiError } from "../errors";
import { audit } from "../log";
import { body, staff } from "./router";

const since = (days: number) => new Date(Date.now() - days * 86400_000);

staff("GET /admin/overview", "SUPPORT", async () => {
  const [users, newUsers, projects, subs, revenue, ai, runs, builds, deployments, queue, errors, tickets, heart, daily] = await Promise.all([
    db.user.count(), db.user.count({ where: { createdAt: { gte: since(30) } } }), db.project.count(),
    db.subscription.groupBy({ by: ["planId"], where: { status: { not: "CANCELLED" }, planId: { not: "free" } }, _count: true }),
    db.payment.groupBy({ by: ["currency"], where: { status: "PAID", paidAt: { gte: monthStart() } }, _sum: { amount: true }, _count: true }),
    db.usageEvent.groupBy({ by: ["provider", "modelId"], where: { createdAt: { gte: monthStart() } }, _sum: { costUsd: true, inputTokens: true, outputTokens: true, cacheReadTokens: true }, _avg: { latencyMs: true }, _count: true }),
    db.run.groupBy({ by: ["status"], where: { createdAt: { gte: since(7) } }, _count: true }), db.build.groupBy({ by: ["status"], where: { createdAt: { gte: since(7) } }, _count: true }), db.deployment.groupBy({ by: ["provider", "status"], where: { createdAt: { gte: since(30) } }, _count: true }),
    db.job.groupBy({ by: ["status"], where: { status: { in: ["QUEUED", "RUNNING"] } }, _count: true }), db.errorEvent.count({ where: { createdAt: { gte: since(1) } } }), db.ticket.count({ where: { status: "open" } }),
    setting<{ at: number; docker: boolean } | null>("workerHeartbeat", null),
    db.$queryRaw`SELECT to_char(d, 'YYYY-MM-DD') AS day, coalesce(sum(u."costUsd"), 0)::float AS cost, count(u.id)::int AS requests FROM generate_series((now() at time zone 'utc')::date - 29, (now() at time zone 'utc')::date, '1 day') d LEFT JOIN "UsageEvent" u ON u."createdAt"::date = d::date GROUP BY d ORDER BY d`,
  ]);
  return { users, newUsers, projects, subs, revenue, ai, runs, builds, deployments, queue, errors, tickets, daily, worker: heart && Date.now() - heart.at < 90_000 ? { up: true, docker: heart.docker } : { up: false, docker: false }, providers: PROVIDERS.map((p) => ({ name: p, configured: configuredProviders().includes(p) })) };
});
staff("GET /admin/users", "SUPPORT", async (c) => {
  const q = c.url.searchParams.get("q") ?? "", page = Math.max(1, Number(c.url.searchParams.get("page")) || 1);
  const where = q ? { OR: [{ email: { contains: q, mode: "insensitive" as const } }, { name: { contains: q, mode: "insensitive" as const } }] } : {};
  const [total, rows] = await Promise.all([db.user.count({ where }), db.user.findMany({ where, orderBy: { createdAt: "desc" }, take: 30, skip: (page - 1) * 30, include: { subscription: true, _count: { select: { projects: true } } } })]);
  const used = new Map((await db.usageEvent.groupBy({ by: ["userId"], where: { userId: { in: rows.map((u) => u.id) }, createdAt: { gte: monthStart() } }, _sum: { credits: true, costUsd: true } })).map((u) => [u.userId, u._sum]));
  return { total, users: rows.map((u) => ({ id: u.id, name: u.name, email: u.email, role: u.role, verified: !!u.emailVerified, suspendedAt: u.suspendedAt, suspendReason: u.suspendReason, bonusCredits: u.bonusCredits, createdAt: u.createdAt, projects: u._count.projects, plan: u.subscription && u.subscription.status !== "CANCELLED" ? u.subscription.planId : "free", periodEnd: u.subscription?.currentPeriodEnd ?? null, credits: used.get(u.id)?.credits ?? 0, costUsd: used.get(u.id)?.costUsd ?? 0 })) };
});
staff("PATCH /admin/users/:id", "ADMIN", async (c) => {
  const b = await body(c, z.object({ suspend: z.string().trim().min(3).max(300).nullable(), role: z.enum(["USER", "SUPPORT", "ADMIN", "SUPER_ADMIN"]), bonusCredits: z.number().min(0).max(1e6), planId: z.string(), planUntil: z.coerce.date().nullable() }).partial());
  const target = await db.user.findUnique({ where: { id: c.params.id }, include: { subscription: true } });
  if (!target) throw new ApiError(404, "User not found");
  const superAdmin = c.user.role === "SUPER_ADMIN";
  if ((b.role !== undefined || ["ADMIN", "SUPER_ADMIN"].includes(target.role)) && !superAdmin) throw new ApiError(403, "Only a super administrator can change administrators or roles");
  if (target.id === c.user.id && (b.role || b.suspend)) throw new ApiError(400, "You cannot change your own role or suspend yourself");
  if (b.planId) {
    if (!(await db.plan.findUnique({ where: { id: b.planId } }))) throw new ApiError(400, "Unknown plan");
    if (target.subscription?.provider === "stripe" && target.subscription.status === "ACTIVE") throw new ApiError(409, "This user has a Stripe subscription. Change it in Stripe.");
    const data = { planId: b.planId, status: "ACTIVE" as const, provider: "manual", externalId: null, cancelAtPeriodEnd: false, currentPeriodEnd: b.planUntil ?? null };
    await db.subscription.upsert({ where: { userId: target.id }, create: { userId: target.id, ...data }, update: data });
  }
  await db.user.update({ where: { id: target.id }, data: { ...(b.suspend !== undefined ? { suspendedAt: b.suspend ? new Date() : null, suspendReason: b.suspend } : {}), role: b.role, bonusCredits: b.bonusCredits } });
  if (b.suspend) await db.session.deleteMany({ where: { userId: target.id } });
  await audit(c.user.id, "user.update", target.id, b, c.ip);
});
staff("GET /admin/projects", "SUPPORT", async (c) => {
  const q = c.url.searchParams.get("q") ?? "";
  return { projects: await db.project.findMany({ where: q ? { OR: [{ name: { contains: q, mode: "insensitive" } }, { owner: { email: { contains: q, mode: "insensitive" } } }] } : {}, orderBy: { updatedAt: "desc" }, take: 50, select: { id: true, name: true, kind: true, runtime: true, siteSlug: true, publishedId: true, updatedAt: true, owner: { select: { email: true } }, sandbox: { select: { status: true } }, _count: { select: { runs: true, builds: true, deployments: true } } } }) };
});
staff("POST /admin/projects/:id/unpublish", "ADMIN", async (c) => { await db.project.update({ where: { id: c.params.id }, data: { publishedId: null } }).catch(() => { throw new ApiError(404, "Project not found"); }); await audit(c.user.id, "project.unpublish", c.params.id, {}, c.ip); });

staff("GET /admin/plans", "ADMIN", async () => ({ plans: await db.plan.findMany({ orderBy: { sort: "asc" }, include: { prices: { orderBy: [{ currency: "asc" }, { interval: "asc" }] } } }) }));
const Limits = z.object({ projects: z.number().int().min(0), credits: z.number().min(0), builds: z.number().int().min(0), members: z.number().int().min(0), memoryMb: z.number().int().min(256).max(8192), priority: z.number().int().min(0).max(100), apps: z.boolean(), export: z.boolean(), integrations: z.boolean(), github: z.boolean(), deploy: z.boolean(), customDomain: z.boolean(), history: z.boolean() });
staff("PATCH /admin/plans/:id", "ADMIN", async (c) => {
  const b = await body(c, z.object({ name: z.string().min(1).max(60), blurb: z.string().max(200), active: z.boolean(), limits: Limits, highlights: z.array(z.string().max(120)).max(10) }).partial());
  if (c.params.id === "free" && b.active === false) throw new ApiError(400, "The free plan cannot be turned off");
  await db.plan.update({ where: { id: c.params.id }, data: b }); await audit(c.user.id, "plan.update", c.params.id, b, c.ip);
});
staff("POST /admin/plans/:id/prices", "ADMIN", async (c) => {
  const b = await body(c, z.object({ country: z.string().regex(/^(\*|[A-Z]{2})$/, "Use a two-letter country code, or * for all"), currency: z.string().regex(/^[A-Z]{3}$/, "Use a three-letter currency code"), interval: z.enum(["MONTH", "YEAR"]), amount: z.number().int().min(0) }));
  await db.planPrice.upsert({ where: { planId_country_currency_interval: { planId: c.params.id, country: b.country, currency: b.currency, interval: b.interval } }, create: { planId: c.params.id, ...b }, update: { amount: b.amount, active: true } });
  await audit(c.user.id, "price.set", c.params.id, b, c.ip);
});
staff("DELETE /admin/prices/:id", "ADMIN", async (c) => { await db.planPrice.update({ where: { id: c.params.id }, data: { active: false } }); await audit(c.user.id, "price.disable", c.params.id, {}, c.ip); });

staff("GET /admin/models", "ADMIN", async () => ({ models: await db.aiModel.findMany({ orderBy: [{ tier: "asc" }, { priority: "asc" }] }), providers: configuredProviders() }));
const price = z.number().min(0).max(1000);
const Model = z.object({ provider: z.enum(PROVIDERS), modelId: z.string().trim().min(1).max(100), label: z.string().trim().min(1).max(80), tier: z.enum(["FAST", "BALANCED", "POWERFUL"]), priority: z.number().int().min(0).max(1000), enabled: z.boolean(), inputPrice: price, outputPrice: price, cacheRead: price, cacheWrite: price });
staff("POST /admin/models", "ADMIN", async (c) => { const b = await body(c, Model); await db.aiModel.create({ data: b }).catch((e) => { throw e.code === "P2002" ? new ApiError(409, "That model is already in this tier") : e; }); await audit(c.user.id, "model.create", b.modelId, b, c.ip); });
staff("PATCH /admin/models/:id", "ADMIN", async (c) => { const b = await body(c, Model.partial()); await db.aiModel.update({ where: { id: c.params.id }, data: b }); await audit(c.user.id, "model.update", c.params.id, b, c.ip); });
staff("DELETE /admin/models/:id", "ADMIN", async (c) => { await db.aiModel.delete({ where: { id: c.params.id } }); await audit(c.user.id, "model.delete", c.params.id, {}, c.ip); });

staff("GET /admin/payments", "ADMIN", async () => ({ payments: await db.payment.findMany({ orderBy: { createdAt: "desc" }, take: 100, include: { user: { select: { email: true } } } }) }));
staff("GET /admin/errors", "SUPPORT", async () => ({ errors: await db.errorEvent.findMany({ orderBy: { id: "desc" }, take: 100 }) }));
staff("GET /admin/audit", "ADMIN", async () => {
  const logs = await db.auditLog.findMany({ orderBy: { id: "desc" }, take: 200 }), names = new Map((await db.user.findMany({ where: { id: { in: logs.flatMap((l) => l.actorId ?? []) } }, select: { id: true, email: true } })).map((u) => [u.id, u.email]));
  return { logs: logs.map((l) => ({ ...l, actor: names.get(l.actorId ?? "") ?? "Deleted user" })) };
});
staff("GET /admin/settings", "ADMIN", async () => ({ creditsPerUsd: await setting("creditsPerUsd", DEFAULT_CREDITS_PER_USD) }));
staff("PUT /admin/settings", "SUPER_ADMIN", async (c) => {
  const b = await body(c, z.object({ creditsPerUsd: z.number().min(1).max(100_000) }));
  await db.setting.upsert({ where: { key: "creditsPerUsd" }, create: { key: "creditsPerUsd", value: b.creditsPerUsd }, update: { value: b.creditsPerUsd } });
  await audit(c.user.id, "settings.update", undefined, b, c.ip);
});
staff("GET /admin/tickets", "SUPPORT", async () => ({ tickets: await db.ticket.findMany({ orderBy: [{ status: "desc" }, { updatedAt: "desc" }], take: 100, include: { user: { select: { email: true, name: true } }, messages: { orderBy: { createdAt: "asc" } } } }) }));
staff("POST /admin/tickets/:id", "SUPPORT", async (c) => {
  const b = await body(c, z.object({ message: z.string().trim().max(5000).optional(), status: z.enum(["open", "answered", "closed"]) }));
  if (!(await db.ticket.findUnique({ where: { id: c.params.id } }))) throw new ApiError(404, "Ticket not found");
  if (b.message) await db.ticketMessage.create({ data: { ticketId: c.params.id, staff: true, body: b.message } });
  await db.ticket.update({ where: { id: c.params.id }, data: { status: b.status } });
});
