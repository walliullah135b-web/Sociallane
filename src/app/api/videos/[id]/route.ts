import { z } from "zod";
import { prisma } from "@/lib/db";
import { handler, parseJson } from "@/lib/http";
import { requireUser } from "@/lib/auth/session";
import { notFound } from "@/lib/errors";
import { deleteVideo, getOwnedVideo } from "@/lib/services/videos";
import { cleanHashtags } from "@/lib/services/posts";
import { audit } from "@/lib/audit";

type P = { id: string };

export const GET = handler<P>(async (_req, { id }) => {
  const { user } = await requireUser();
  const video = await getOwnedVideo(user.id, id);
  const [suggestion, posts] = await Promise.all([
    prisma.aiSuggestion.findFirst({ where: { videoId: id }, orderBy: { createdAt: "desc" } }),
    prisma.post.findMany({
      where: { videoId: id, userId: user.id },
      orderBy: { scheduledAt: "asc" },
      include: { socialAccount: { select: { id: true, displayName: true, platform: true, username: true } } },
    }),
  ]);
  return { video, suggestion, posts };
});

const patch = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  folderId: z.string().max(40).nullable().optional(),
  preferredTitle: z.string().max(300).nullable().optional(),
  preferredCaption: z.string().max(10000).nullable().optional(),
  preferredDescription: z.string().max(10000).nullable().optional(),
  preferredHashtags: z.array(z.string().max(101)).max(40).optional(),
});

export const PATCH = handler<P>(async (req, { id }) => {
  const { user } = await requireUser();
  await getOwnedVideo(user.id, id);
  const body = await parseJson(req, patch);
  if (body.folderId) {
    const f = await prisma.folder.findFirst({ where: { id: body.folderId, userId: user.id } });
    if (!f) throw notFound("Folder not found");
  }
  const video = await prisma.video.update({
    where: { id },
    data: { ...body, preferredHashtags: body.preferredHashtags ? cleanHashtags(body.preferredHashtags) : undefined },
  });
  return { video };
});

export const DELETE = handler<P>(async (_req, { id }) => {
  const { user } = await requireUser();
  await deleteVideo(user.id, id);
  await audit("video.delete", { userId: user.id, targetType: "video", targetId: id });
  return { ok: true };
});
