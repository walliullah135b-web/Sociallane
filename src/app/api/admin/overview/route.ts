import { prisma } from "@/lib/db";
import { handler } from "@/lib/http";
import { requireUser } from "@/lib/auth/session";
import { env } from "@/lib/env";
import { diskStatus } from "@/lib/storage/disk";

/** Admin-only, aggregate operational data. Admins cannot read other users' content or tokens. */
export const GET = handler(async () => {
  await requireUser({ admin: true });
  const since = new Date(Date.now() - 24 * 3600_000);
  const [users, verified, posts, failed24h, jobsFailed, heartbeat] = await Promise.all([
    prisma.user.count(),
    prisma.user.count({ where: { emailVerifiedAt: { not: null } } }),
    prisma.post.groupBy({ by: ["status"], _count: true }),
    prisma.post.groupBy({ by: ["platform"], where: { status: "FAILED", updatedAt: { gt: since } }, _count: true }),
    prisma.job.count({ where: { status: "FAILED", updatedAt: { gt: since } } }),
    prisma.workerHeartbeat.findMany({ orderBy: { lastBeatAt: "desc" }, take: 5 }),
  ]);
  const disk = env().STORAGE_DRIVER === "local" ? await diskStatus().catch(() => null) : null;
  return { users, verified, posts, failed24h, jobsFailed, workers: heartbeat, disk, retentionDays: env().VIDEO_RETENTION_DAYS };
});
