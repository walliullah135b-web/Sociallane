import { z } from "zod";
import { prisma } from "@/lib/db";
import { handler, parseJson, clientIp } from "@/lib/http";
import { destroyAllSessions, requireUser } from "@/lib/auth/session";
import { hashPassword, passwordSchema, verifyPassword } from "@/lib/auth/password";
import { rateLimit } from "@/lib/ratelimit";
import { badRequest } from "@/lib/errors";
import { audit } from "@/lib/audit";

export const POST = handler(async (req) => {
  const { user, sessionId } = await requireUser({ verified: false });
  await rateLimit(`pwchange:${user.id}`, 10, 3600);
  const body = await parseJson(req, z.object({ current: z.string().max(200), next: passwordSchema }));
  if (!(await verifyPassword(user.passwordHash, body.current))) throw badRequest("Current password is incorrect");
  await prisma.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(body.next) } });
  await destroyAllSessions(user.id, sessionId); // sign out every other device
  await audit("auth.password_changed", { userId: user.id, ip: clientIp(req) });
  return { ok: true };
});
