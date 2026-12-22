import { db, type User } from "@/lib/db";
import { env } from "@/lib/env";
import { sha256, token } from "@/lib/crypto";
import { ApiError } from "./errors";

const SECURE = env.appUrl.startsWith("https");
export const COOKIE = SECURE ? "__Host-aib" : "aib";
const DAYS = 30;
export const cookie = (name: string, value: string, maxAge: number) => `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${SECURE ? "; Secure" : ""}`;
export const readCookie = (header: string | null, name: string) => header?.split(/;\s*/).find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1);

export async function startSession(userId: string, userAgent?: string | null) {
  const t = token();
  await db.session.create({ data: { id: sha256(t), userId, userAgent: userAgent?.slice(0, 200), expiresAt: new Date(Date.now() + DAYS * 86400_000) } });
  return cookie(COOKIE, t, DAYS * 86400);
}
export async function sessionUser(cookieHeader: string | null): Promise<User | null> {
  const t = readCookie(cookieHeader, COOKIE);
  if (!t) return null;
  const s = await db.session.findUnique({ where: { id: sha256(t) }, include: { user: true } });
  return s && s.expiresAt > new Date() && !s.user.suspendedAt ? s.user : null;
}
export async function issueToken(userId: string, purpose: "verify" | "reset", hours: number) {
  const t = token();
  await db.userToken.deleteMany({ where: { userId, purpose } });
  await db.userToken.create({ data: { id: sha256(t), userId, purpose, expiresAt: new Date(Date.now() + hours * 3600_000) } });
  return t;
}
export async function useToken(t: string, purpose: string) {
  const r = await db.userToken.findUnique({ where: { id: sha256(t) } });
  if (!r || r.purpose !== purpose || r.expiresAt < new Date() || !(await db.userToken.deleteMany({ where: { id: r.id } })).count) throw new ApiError(400, "This link has expired. Request a new one.");
  return r.userId;
}
/** ADMIN_EMAIL becomes an administrator only after proving it owns the address. */
export async function promoteIfAdmin(u: { id: string; email: string }) {
  if (env.adminEmail && u.email === env.adminEmail) await db.user.update({ where: { id: u.id }, data: { role: "SUPER_ADMIN" } });
}
