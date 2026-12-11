import { z } from "zod";
import { prisma } from "@/lib/db";
import { handler, parseJson, clientIp } from "@/lib/http";
import { rateLimit } from "@/lib/ratelimit";
import { burnPasswordCheck, verifyPassword } from "@/lib/auth/password";
import { createSession, toSafeUser } from "@/lib/auth/session";
import { ApiError } from "@/lib/errors";
import { audit } from "@/lib/audit";

const schema = z.object({ email: z.string().trim().toLowerCase().max(254), password: z.string().max(200) });
const LOCK_AFTER = 10;
const LOCK_MS = 15 * 60_000;

export const POST = handler(async (req) => {
  const ip = clientIp(req);
  await rateLimit(`login:ip:${ip}`, 30, 900);
  const body = await parseJson(req, schema);
  await rateLimit(`login:email:${body.email}`, 10, 900);
  const invalid = new ApiError(401, "Incorrect email or password", "invalid_credentials");

  const user = await prisma.user.findUnique({ where: { email: body.email } });
  if (!user) {
    await burnPasswordCheck(body.password);
    throw invalid;
  }
  if (user.lockedUntil && user.lockedUntil > new Date()) throw new ApiError(423, "Too many failed attempts. Try again in a few minutes or reset your password.", "locked");
  if (!(await verifyPassword(user.passwordHash, body.password))) {
    const fails = user.failedLoginCount + 1;
    await prisma.user.update({
      where: { id: user.id },
      data: fails >= LOCK_AFTER ? { failedLoginCount: 0, lockedUntil: new Date(Date.now() + LOCK_MS) } : { failedLoginCount: fails },
    });
    await audit("auth.login_failed", { userId: user.id, ip });
    throw invalid;
  }
  await prisma.user.update({ where: { id: user.id }, data: { failedLoginCount: 0, lockedUntil: null } });
  await createSession(user.id, { ip, userAgent: req.headers.get("user-agent") });
  await audit("auth.login", { userId: user.id, ip });
  return { ok: true, user: toSafeUser(user) };
});
