import { handler } from "@/lib/http";
import { requireUser } from "@/lib/auth/session";
import { rateLimit } from "@/lib/ratelimit";
import { sendVerificationEmail } from "@/lib/auth/tokens";

export const POST = handler(async () => {
  const { user } = await requireUser({ verified: false });
  if (user.emailVerifiedAt) return { ok: true, alreadyVerified: true };
  await rateLimit(`resend:${user.id}`, 3, 3600);
  await sendVerificationEmail(user);
  return { ok: true };
});
