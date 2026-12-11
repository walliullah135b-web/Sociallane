import { z } from "zod";
import { prisma } from "@/lib/db";
import { handler, parseQuery } from "@/lib/http";
import { requireUser } from "@/lib/auth/session";

const query = z.object({
  platform: z.enum(["TIKTOK", "FACEBOOK", "YOUTUBE", "INSTAGRAM", "X"]).optional(),
  status: z.enum(["PUBLISHED", "FAILED"]).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
});

/** Publishing history with the latest *platform-reported* metrics. Nothing is estimated. */
export const GET = handler(async (req) => {
  const { user } = await requireUser();
  const q = parseQuery(req, query);
  const where = {
    userId: user.id,
    status: q.status ? { equals: q.status } : { in: ["PUBLISHED" as const, "FAILED" as const] },
    ...(q.platform ? { platform: q.platform } : {}),
  };
  const [items, total, totals] = await Promise.all([
    prisma.post.findMany({
      where,
      orderBy: [{ publishedAt: { sort: "desc", nulls: "last" } }, { updatedAt: "desc" }],
      skip: (q.page - 1) * 50,
      take: 50,
      omit: { remoteState: true },
      include: {
        video: { select: { id: true, title: true, thumbnailKey: true, deletedAt: true } },
        socialAccount: { select: { displayName: true, platform: true } },
        metrics: { orderBy: { fetchedAt: "desc" }, take: 1 },
      },
    }),
    prisma.post.count({ where }),
    prisma.post.groupBy({ by: ["platform", "status"], where: { userId: user.id, status: { in: ["PUBLISHED", "FAILED"] } }, _count: true }),
  ]);
  return { items, total, page: q.page, totals };
});
