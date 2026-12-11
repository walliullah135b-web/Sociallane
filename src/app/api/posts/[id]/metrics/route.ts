import { prisma } from "@/lib/db";
import { handler } from "@/lib/http";
import { requireUser } from "@/lib/auth/session";
import { rateLimit } from "@/lib/ratelimit";
import { conflict } from "@/lib/errors";
import { getOwnedPost } from "@/lib/services/posts";
import { refreshMetrics } from "@/lib/maintenance";

/** On-demand metrics refresh (the only way X metrics are fetched, since X reads cost credits). */
export const POST = handler<{ id: string }>(async (_req, { id }) => {
  const { user } = await requireUser();
  const post = await getOwnedPost(user.id, id);
  if (post.status !== "PUBLISHED") throw conflict("Metrics are only available for published posts");
  await rateLimit(`metrics:${user.id}`, 30, 3600);
  await refreshMetrics(new Date(), { postIds: [id], includePaid: true });
  return { metrics: await prisma.metricSnapshot.findFirst({ where: { postId: id }, orderBy: { fetchedAt: "desc" } }) };
});
