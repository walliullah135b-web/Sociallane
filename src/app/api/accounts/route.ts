import { prisma } from "@/lib/db";
import { handler } from "@/lib/http";
import { requireUser } from "@/lib/auth/session";
import { getAdapter, PLATFORMS } from "@/lib/platforms";

export const GET = handler(async () => {
  const { user } = await requireUser();
  const accounts = await prisma.socialAccount.findMany({
    where: { userId: user.id, status: { not: "DISCONNECTED" } },
    orderBy: [{ platform: "asc" }, { createdAt: "asc" }],
    select: {
      id: true, platform: true, displayName: true, username: true, avatarUrl: true, status: true, statusReason: true,
      tokenExpiresAt: true, scopes: true, dailyLimit: true, weeklyLimit: true, minIntervalMinutes: true,
      consecutiveFailures: true, lastCheckedAt: true, createdAt: true,
      _count: { select: { posts: { where: { status: { in: ["SCHEDULED", "AWAITING_APPROVAL"] } } } } },
    },
  });
  const platforms = PLATFORMS.map((p) => {
    const a = getAdapter(p);
    return { platform: p, label: a.label, configured: a.isConfigured(), requirements: a.requirements, metricsCostMoney: Boolean(a.metricsCostMoney) };
  });
  return {
    accounts,
    platforms,
    defaults: { dailyLimit: user.defaultDailyLimit, weeklyLimit: user.defaultWeeklyLimit, minIntervalMinutes: user.defaultMinInterval },
  };
});
