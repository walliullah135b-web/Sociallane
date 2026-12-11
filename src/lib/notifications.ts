import { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { sendEmail } from "./email";
import { env } from "./env";

export type NotificationType =
  | "post_published"
  | "post_failed"
  | "account_disconnected"
  | "token_expired"
  | "approval_needed"
  | "post_upcoming"
  | "platform_error"
  | "safety_warning"
  | "ai_ready"
  | "storage_cleanup"
  | "disk_low";

// Types important enough to email (when the user has email notifications on).
const EMAIL_TYPES = new Set<NotificationType>([
  "post_failed",
  "account_disconnected",
  "token_expired",
  "approval_needed",
  "safety_warning",
]);

export async function notify(
  userId: string,
  n: { type: NotificationType; title: string; body: string; link?: string; dedupeKey?: string },
) {
  try {
    await prisma.notification.create({
      data: { userId, type: n.type, title: n.title, body: n.body, link: n.link, dedupeKey: n.dedupeKey },
    });
  } catch (err) {
    // Unique (userId, dedupeKey) violation = already notified: skip silently.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") return;
    throw err;
  }
  if (!EMAIL_TYPES.has(n.type)) return;
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user?.emailNotifications || !user.emailVerifiedAt) return;
  try {
    await sendEmail(user.email, n.title, n.body, n.link ? { label: "Open SocialLane", url: new URL(n.link, env().APP_URL).toString() } : undefined);
  } catch (err) {
    console.error("[notify] email failed", err);
  }
}
