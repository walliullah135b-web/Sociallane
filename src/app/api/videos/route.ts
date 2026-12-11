import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { handler, parseJson, parseQuery } from "@/lib/http";
import { requireUser } from "@/lib/auth/session";
import { rateLimit } from "@/lib/ratelimit";
import { env } from "@/lib/env";
import { initUpload, initUploadSchema } from "@/lib/services/videos";

const listQuery = z.object({
  q: z.string().max(200).optional(),
  folderId: z.string().max(40).optional(),
  status: z.enum(["UPLOADING", "PROCESSING", "READY", "FAILED"]).optional(),
  platform: z.enum(["TIKTOK", "FACEBOOK", "YOUTUBE", "INSTAGRAM", "X"]).optional(),
  sort: z.enum(["new", "old", "name", "size"]).default("new"),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(24),
});

export const GET = handler(async (req) => {
  const { user } = await requireUser();
  const q = parseQuery(req, listQuery);
  const where: Prisma.VideoWhereInput = {
    userId: user.id,
    deletedAt: null,
    ...(q.q ? { OR: [{ title: { contains: q.q, mode: "insensitive" } }, { originalFilename: { contains: q.q, mode: "insensitive" } }] } : {}),
    ...(q.folderId ? { folderId: q.folderId === "none" ? null : q.folderId } : {}),
    ...(q.status ? { status: q.status } : {}),
    ...(q.platform ? { posts: { some: { platform: q.platform, status: { notIn: ["CANCELLED"] } } } } : {}),
  };
  const orderBy: Prisma.VideoOrderByWithRelationInput =
    q.sort === "old" ? { createdAt: "asc" } : q.sort === "name" ? { title: "asc" } : q.sort === "size" ? { sizeBytes: "desc" } : { createdAt: "desc" };
  const [items, total] = await Promise.all([
    prisma.video.findMany({
      where,
      orderBy,
      skip: (q.page - 1) * q.limit,
      take: q.limit,
      include: { folder: { select: { id: true, name: true } }, posts: { where: { status: { notIn: ["CANCELLED"] } }, select: { platform: true, status: true } } },
    }),
    prisma.video.count({ where }),
  ]);
  return {
    total,
    page: q.page,
    items: items.map(({ posts, ...v }) => ({
      ...v,
      platforms: [...new Set(posts.map((p) => p.platform))],
      postCounts: posts.reduce<Record<string, number>>((acc, p) => ((acc[p.status] = (acc[p.status] ?? 0) + 1), acc), {}),
    })),
  };
});

export const POST = handler(async (req) => {
  const { user } = await requireUser();
  await rateLimit(`upload:${user.id}`, 100, 3600);
  const body = await parseJson(req, initUploadSchema);
  return initUpload(user.id, body, env().APP_URL);
});
