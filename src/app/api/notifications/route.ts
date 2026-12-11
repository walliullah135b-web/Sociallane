import { prisma } from "@/lib/db";
import { handler } from "@/lib/http";
import { requireUser } from "@/lib/auth/session";

export const GET = handler(async (req) => {
  const { user } = await requireUser({ verified: false });
  const unreadOnly = req.nextUrl.searchParams.get("unread") === "1";
  const [items, unread] = await Promise.all([
    prisma.notification.findMany({ where: { userId: user.id, ...(unreadOnly ? { readAt: null } : {}) }, orderBy: { createdAt: "desc" }, take: 50 }),
    prisma.notification.count({ where: { userId: user.id, readAt: null } }),
  ]);
  return { items, unread };
});
