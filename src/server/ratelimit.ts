import { db } from "@/lib/db";

/** Fixed-window counter shared by all processes. Returns false when over the limit. */
export async function hit(key: string, max: number, seconds: number) {
  const r = await db.$queryRaw<{ count: number }[]>`
    INSERT INTO "RateLimit" (key, count, "expiresAt") VALUES (${key}, 1, now() + make_interval(secs => ${seconds}))
    ON CONFLICT (key) DO UPDATE SET
      count = CASE WHEN "RateLimit"."expiresAt" < now() THEN 1 ELSE "RateLimit".count + 1 END,
      "expiresAt" = CASE WHEN "RateLimit"."expiresAt" < now() THEN now() + make_interval(secs => ${seconds}) ELSE "RateLimit"."expiresAt" END
    RETURNING count`;
  return Number(r[0].count) <= max;
}
