import { prisma } from "@/lib/db";
import { handler, json } from "@/lib/http";
import { requireUser, toSafeUser } from "@/lib/auth/session";

/** Personal data export (tokens excluded). */
export const GET = handler(async () => {
  const { user } = await requireUser({ verified: false });
  const [accounts, videos, posts, templates] = await Promise.all([
    prisma.socialAccount.findMany({ where: { userId: user.id }, select: { platform: true, displayName: true, username: true, status: true, createdAt: true } }),
    prisma.video.findMany({ where: { userId: user.id }, select: { id: true, title: true, originalFilename: true, sizeBytes: true, durationSec: true, createdAt: true, deletedAt: true } }),
    prisma.post.findMany({ where: { userId: user.id }, select: { id: true, platform: true, title: true, caption: true, hashtags: true, scheduledAt: true, status: true, publishedAt: true, remoteUrl: true } }),
    prisma.scheduleTemplate.findMany({ where: { userId: user.id } }),
  ]);
  return json(
    { exportedAt: new Date().toISOString(), user: toSafeUser(user), accounts, videos, posts, templates },
    { headers: { "content-disposition": `attachment; filename="sociallane-export.json"` } },
  );
});
