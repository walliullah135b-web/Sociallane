import { prisma } from "@/lib/db";
import { handler } from "@/lib/http";
import { requireUser } from "@/lib/auth/session";
import { getOwnedVideo } from "@/lib/services/videos";

export const GET = handler<{ id: string }>(async (_req, { id }) => {
  const { user } = await requireUser();
  const video = await getOwnedVideo(user.id, id);
  const suggestions = await prisma.aiSuggestion.findMany({ where: { videoId: id, userId: user.id }, orderBy: { createdAt: "desc" }, take: 10 });
  return { aiStatus: video.aiStatus, aiError: video.aiError, suggestions };
});
