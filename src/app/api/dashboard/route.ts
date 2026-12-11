import { DateTime } from "luxon";
import { prisma } from "@/lib/db";
import { handler } from "@/lib/http";
import { requireUser } from "@/lib/auth/session";

export const GET = handler(async () => {
  const { user } = await requireUser();
  const now = new Date();
  const tz = user.timezone;
  const monthStart = DateTime.now().setZone(tz).startOf("month");
  const sixMonthsAgo = monthStart.minus({ months: 5 }).toUTC().toJSDate();

  const [videos, byStatus, accounts, upcoming, recent, monthly, heartbeat] = await Promise.all([
    prisma.video.count({ where: { userId: user.id, deletedAt: null } }),
    prisma.post.groupBy({ by: ["status"], where: { userId: user.id }, _count: true }),
    prisma.socialAccount.findMany({ where: { userId: user.id, status: { not: "DISCONNECTED" } }, select: { id: true, platform: true, displayName: true, status: true } }),
    prisma.post.findMany({
      where: { userId: user.id, status: { in: ["SCHEDULED", "AWAITING_APPROVAL"] }, scheduledAt: { gte: now } },
      orderBy: { scheduledAt: "asc" },
      take: 6,
      select: { id: true, title: true, caption: true, platform: true, status: true, scheduledAt: true, videoId: true, socialAccount: { select: { displayName: true } } },
    }),
    prisma.publishLog.findMany({
      where: { post: { userId: user.id }, event: { in: ["published", "preflight_failed", "error_permanent", "error_auth", "error_unknown_outcome", "paused", "needs_approval"] } },
      orderBy: { createdAt: "desc" },
      take: 8,
      include: { post: { select: { id: true, platform: true, title: true, caption: true } } },
    }),
    prisma.$queryRaw<{ month: string; status: string; count: bigint }[]>`
      SELECT to_char(date_trunc('month', COALESCE("publishedAt", "scheduledAt") AT TIME ZONE 'UTC' AT TIME ZONE ${tz}), 'YYYY-MM') AS month,
             "status"::text AS status, count(*) AS count
      FROM "Post"
      WHERE "userId" = ${user.id} AND "status" IN ('PUBLISHED','FAILED','SCHEDULED') AND COALESCE("publishedAt", "scheduledAt") >= ${sixMonthsAgo}
      GROUP BY 1, 2 ORDER BY 1`,
    prisma.workerHeartbeat.findFirst({ orderBy: { lastBeatAt: "desc" } }),
  ]);
  const count = (s: string) => byStatus.find((b) => b.status === s)?._count ?? 0;
  const months = Array.from({ length: 6 }, (_, i) => monthStart.minus({ months: 5 - i }).toFormat("yyyy-LL"));
  return {
    stats: {
      videos,
      scheduled: count("SCHEDULED"),
      awaitingApproval: count("AWAITING_APPROVAL"),
      published: count("PUBLISHED"),
      failed: count("FAILED"),
      paused: count("PAUSED"),
      accounts: accounts.length,
    },
    accounts,
    upcoming,
    recent,
    monthly: months.map((m) => ({
      month: m,
      published: Number(monthly.find((r) => r.month === m && r.status === "PUBLISHED")?.count ?? 0),
      failed: Number(monthly.find((r) => r.month === m && r.status === "FAILED")?.count ?? 0),
      scheduled: Number(monthly.find((r) => r.month === m && r.status === "SCHEDULED")?.count ?? 0),
    })),
    worker: { lastBeatAt: heartbeat?.lastBeatAt ?? null, healthy: Boolean(heartbeat && now.getTime() - heartbeat.lastBeatAt.getTime() < 5 * 60_000) },
    publishingPaused: user.publishingPaused,
  };
});
