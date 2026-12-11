import { z } from "zod";
import { prisma } from "@/lib/db";
import { handler, parseJson, clientIp } from "@/lib/http";
import { rateLimit } from "@/lib/ratelimit";
import { consumeEmailToken } from "@/lib/auth/tokens";
import { hashPassword, passwordSchema } from "@/lib/auth/password";
import { destroyAllSessions } from "@/lib/auth/session";
import { badRequest } from "@/lib/errors";
import { audit } from "@/lib/audit";

const schema = z.object({ token: z.string().max(100), password: passwordSchema });

export const POST = handler(async (req) => {
  const ip = clientIp(req);
  await rateLimit(`reset:${ip}`, 10, 3600);
  const body = await parseJson(req, schema);
  const userId = await consumeEmailToken(body.token, "RESET_PASSWORD");
  if (!userId) throw badRequest("This reset link is invalid or has expired. Request a new one.");
  await prisma.user.update({
    where: { id: userId },
    // Resetting via email also proves ownership of the address.
    data: { passwordHash: await hashPassword(body.password), failedLoginCount: 0, lockedUntil: null, emailVerifiedAt: new Date() },
  });
  await destroyAllSessions(userId);
  await audit("auth.password_reset", { userId, ip });
  return { ok: true };
});
