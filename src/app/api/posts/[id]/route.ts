import { prisma } from "@/lib/db";
import { handler, parseJson } from "@/lib/http";
import { requireUser } from "@/lib/auth/session";
import { cancelPost, getOwnedPost, updatePost, updatePostSchema } from "@/lib/services/posts";

type P = { id: string };

export const GET = handler<P>(async (_req, { id }) => {
  const { user } = await requireUser();
  const post = await getOwnedPost(user.id, id);
  const metrics = await prisma.metricSnapshot.findFirst({ where: { postId: id }, orderBy: { fetchedAt: "desc" } });
  const { remoteState, socialAccount, ...rest } = post;
  return {
    post: {
      ...rest,
      awaitingConfirmation: Boolean((remoteState as Record<string, unknown> | null)?.awaitingConfirmation),
      socialAccount: { id: socialAccount.id, displayName: socialAccount.displayName, platform: socialAccount.platform, username: socialAccount.username, status: socialAccount.status },
    },
    metrics,
  };
});

export const PATCH = handler<P>(async (req, { id }) => {
  const { user } = await requireUser();
  const r = await updatePost(user.id, id, await parseJson(req, updatePostSchema));
  return { blocked: r.blocked, verdict: r.verdict, post: { id: r.post.id, status: r.post.status, scheduledAt: r.post.scheduledAt, approvedAt: r.post.approvedAt } };
});

export const DELETE = handler<P>(async (_req, { id }) => {
  const { user } = await requireUser();
  await cancelPost(user.id, id);
  return { ok: true };
});
