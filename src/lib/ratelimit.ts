import { prisma } from "./db";
import { tooMany } from "./errors";

/**
 * Fixed-window rate limiter stored in Postgres so it works across multiple
 * web instances without Redis. A single atomic upsert per check.
 */
export async function rateLimit(key: string, limit: number, windowSec: number): Promise<void> {
  const rows = await prisma.$queryRaw<{ count: number }[]>`
    INSERT INTO "RateLimitBucket" ("key", "count", "resetAt")
    VALUES (${key}, 1, now() + make_interval(secs => ${windowSec}))
    ON CONFLICT ("key") DO UPDATE SET
      "count" = CASE WHEN "RateLimitBucket"."resetAt" < now() THEN 1 ELSE "RateLimitBucket"."count" + 1 END,
      "resetAt" = CASE WHEN "RateLimitBucket"."resetAt" < now()
                       THEN now() + make_interval(secs => ${windowSec})
                       ELSE "RateLimitBucket"."resetAt" END
    RETURNING "count"`;
  if ((rows[0]?.count ?? 0) > limit) throw tooMany();
}

export async function cleanupRateLimits() {
  await prisma.rateLimitBucket.deleteMany({ where: { resetAt: { lt: new Date() } } });
}
