import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { handler, parseJson, parseQuery } from "@/lib/http";
import { requireUser } from "@/lib/auth/session";
import { createPosts, createPostsSchema } from "@/lib/services/posts";

const STATUSES = ["DRAFT", "AWAITING_APPROVAL", "SCHEDULED", "PROCESSING", "PUBLISHING", "PUBLISHED", "FAILED", "CANCELLED", "PAUSED"] as const;
const query = z.object({
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
  status: z.string().max(200).optional(), // comma separated
  platform: z.string().max(100).optional(),
  accountId: z.string().max(40).optional(),
  videoId: z.string().max(40).optional(),
  q: z.string().max(200).optional(),
  sort: z.enum(["asc", "desc"]).default("asc"),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});

export const GET = handler(async (req) => {
  const { user } = await requireUser();
  const q = parseQuery(req, query);
  const statuses = q.status?.split(",").filter((s): s is (typeof STATUSES)[number] => (STATUSES as readonly string[]).includes(s));
  const platforms = q.platform?.split(",").filter((p) => ["TIKTOK", "FACEBOOK", "YOUTUBE", "INSTAGRAM", "X"].includes(p)) as Prisma.EnumPlatformFilter["in"];
  const where: Prisma.PostWhereInput = {
    userId: user.id,
    ...(statuses?.length ? { status: { in: statuses } } : {}),
    ...(platforms?.length ? { platform: { in: platforms } } : {}),
    ...(q.accountId ? { socialAccountId: q.accountId } : {}),
    ...(q.videoId ? { videoId: q.videoId } : {}),
    ...(q.from || q.to ? { scheduledAt: { ...(q.from ? { gte: new Date(q.from) } : {}), ...(q.to ? { lt: new Date(q.to) } : {}) } } : {}),
    ...(q.q ? { OR: [{ title: { contains: q.q, mode: "insensitive" } }, { caption: { contains: q.q, mode: "insensitive" } }, { video: { title: { contains: q.q, mode: "insensitive" } } }] } : {}),
  };
  const [items, total] = await Promise.all([
    prisma.post.findMany({
      where,
      orderBy: { scheduledAt: q.sort },
      skip: (q.page - 1) * q.limit,
      take: q.limit,
      omit: { remoteState: true },
      include: {
        video: { select: { id: true, title: true, thumbnailKey: true, durationSec: true, deletedAt: true } },
        socialAccount: { select: { id: true, displayName: true, platform: true, username: true, status: true } },
      },
    }),
    prisma.post.count({ where }),
  ]);
  return { items, total, page: q.page };
});

export const POST = handler(async (req) => {
  const { user } = await requireUser();
  const body = await parseJson(req, createPostsSchema);
  return createPosts(user.id, body);
});
