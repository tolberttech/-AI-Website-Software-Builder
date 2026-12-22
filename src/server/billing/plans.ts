import { db } from "@/lib/db";
import { ApiError } from "../errors";

export type Limits = {
  projects: number; credits: number; builds: number; members: number; memoryMb: number; priority: number;
  apps: boolean; export: boolean; integrations: boolean; github: boolean; deploy: boolean; customDomain: boolean; history: boolean;
};
export type Feature = { [K in keyof Limits]: Limits[K] extends boolean ? K : never }[keyof Limits];

/** 1 credit is 1 US cent of AI provider cost. Change `creditsPerUsd` in admin settings to add a margin. */
export const DEFAULT_CREDITS_PER_USD = 100;

const base: Limits = { projects: 2, credits: 50, builds: 10, members: 0, memoryMb: 512, priority: 0, apps: false, export: false, integrations: false, github: false, deploy: false, customDomain: false, history: false };
export const PLANS: { id: string; name: string; blurb: string; limits: Limits; usd: [number, number] | null; highlights: string[] }[] = [
  { id: "free", name: "Free", blurb: "Try it with a real website", limits: base, usd: [0, 0], highlights: ["2 projects", "50 AI credits a month", "Starter templates and preview", "Publish on our subdomain"] },
  { id: "starter", name: "Starter", blurb: "For freelancers and small organisations", usd: [1500, 15000], limits: { ...base, projects: 10, credits: 500, builds: 50, export: true, integrations: true }, highlights: ["10 projects", "500 AI credits a month", "Download your source code", "Basic integrations"] },
  { id: "pro", name: "Professional", blurb: "Websites and full-stack applications", usd: [3900, 39000], limits: { ...base, projects: 40, credits: 1500, builds: 300, memoryMb: 768, export: true, integrations: true, apps: true, github: true, deploy: true, customDomain: true, history: true }, highlights: ["Full-stack apps with PostgreSQL", "1,500 AI credits a month", "GitHub, Vercel and Netlify", "Custom domains and version history"] },
  { id: "business", name: "Business", blurb: "For teams and agencies", usd: [9900, 99000], limits: { ...base, projects: 200, credits: 4500, builds: 1500, members: 10, memoryMb: 1536, priority: 10, export: true, integrations: true, apps: true, github: true, deploy: true, customDomain: true, history: true }, highlights: ["Everything in Professional", "4,500 AI credits a month", "10 collaborators per project", "Priority processing"] },
  { id: "enterprise", name: "Enterprise", blurb: "Custom terms and capacity", usd: null, limits: { ...base, projects: 5000, credits: 50000, builds: 20000, members: 200, memoryMb: 2048, priority: 20, export: true, integrations: true, apps: true, github: true, deploy: true, customDomain: true, history: true }, highlights: ["Custom limits and pricing", "Team management", "Custom integrations", "Dedicated support"] },
];

export const monthStart = (d = new Date()) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));

/** A paid plan stays usable for three days after its period ends, so a slow renewal does not lock anyone out. */
const GRACE_MS = 3 * 86400_000;
export async function entitlement(userId: string) {
  const user = await db.user.findUniqueOrThrow({ where: { id: userId }, include: { subscription: { include: { plan: true } } } });
  const sub = user.subscription;
  const live = sub && sub.status !== "CANCELLED" && (!sub.currentPeriodEnd || sub.currentPeriodEnd.getTime() + GRACE_MS > Date.now());
  const plan = live ? sub.plan : await db.plan.findUniqueOrThrow({ where: { id: "free" } });
  return { planId: plan.id, planName: plan.name, limits: plan.limits as Limits, subscription: live ? sub : null, bonusCredits: user.bonusCredits, suspended: !!user.suspendedAt };
}

export async function usage(userId: string) {
  const since = monthStart();
  const [credits, builds, projects] = await Promise.all([
    db.usageEvent.aggregate({ where: { userId, createdAt: { gte: since } }, _sum: { credits: true, costUsd: true }, _count: true }),
    db.build.count({ where: { project: { ownerId: userId }, createdAt: { gte: since }, status: { not: "UNAVAILABLE" } } }),
    db.project.count({ where: { ownerId: userId } }),
  ]);
  return { credits: credits._sum.credits ?? 0, requests: credits._count, builds, projects };
}

export async function creditsLeft(userId: string) {
  const [e, u] = await Promise.all([entitlement(userId), usage(userId)]);
  return e.suspended ? 0 : e.limits.credits + e.bonusCredits - u.credits;
}

export async function requireFeature(userId: string, f: Feature, label: string) {
  const e = await entitlement(userId);
  if (!e.limits[f]) throw new ApiError(402, `${label} is not included in the ${e.planName} plan. Upgrade to use it.`, "upgrade");
  return e;
}
export async function requireRoom(userId: string, what: "projects" | "builds") {
  const [e, u] = await Promise.all([entitlement(userId), usage(userId)]);
  if (u[what] >= e.limits[what]) throw new ApiError(402, `You have used all ${e.limits[what]} ${what} in the ${e.planName} plan${what === "builds" ? " this month" : ""}. Upgrade for more.`, "upgrade");
}

export async function setting<T>(key: string, fallback: T): Promise<T> {
  const s = await db.setting.findUnique({ where: { key } });
  return s ? (s.value as T) : fallback;
}
