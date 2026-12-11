import { prisma } from "@/lib/db";
import { handler } from "@/lib/http";
import { requireUser } from "@/lib/auth/session";
import { getOwnedPost } from "@/lib/services/posts";

export const GET = handler<{ id: string }>(async (_req, { id }) => {
  const { user } = await requireUser();
  await getOwnedPost(user.id, id);
  return { logs: await prisma.publishLog.findMany({ where: { postId: id }, orderBy: { createdAt: "asc" }, take: 500 }) };
});
