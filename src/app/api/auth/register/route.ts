import { z } from "zod";
import { prisma } from "@/lib/db";
import { handler, parseJson, clientIp } from "@/lib/http";
import { rateLimit } from "@/lib/ratelimit";
import { hashPassword, passwordSchema } from "@/lib/auth/password";
import { createSession, toSafeUser } from "@/lib/auth/session";
import { sendVerificationEmail } from "@/lib/auth/tokens";
import { sendEmail } from "@/lib/email";
import { audit } from "@/lib/audit";
import { isValidTimezone, DEFAULT_TZ } from "@/lib/time";

const schema = z.object({
  name: z.string().trim().min(1, "Name is required").max(100),
  email: z.string().trim().toLowerCase().email().max(254),
  password: passwordSchema,
  timezone: z.string().max(64).optional(),
});

export const POST = handler(async (req) => {
  const ip = clientIp(req);
  await rateLimit(`register:${ip}`, 10, 3600);
  const body = await parseJson(req, schema);
  const existing = await prisma.user.findUnique({ where: { email: body.email } });
  if (existing) {
    // Don't reveal that the address is registered; tell the owner instead.
    await sendEmail(existing.email, "SocialLane sign-up attempt", "Someone tried to create a SocialLane account with your email address. If it was you, sign in or reset your password instead.");
    await audit("auth.register_existing", { userId: existing.id, ip });
    return { ok: true, verifyEmail: true };
  }
  const admins = (process.env.ADMIN_EMAILS ?? "").toLowerCase().split(",").map((s) => s.trim()).filter(Boolean);
  const isFirst = (await prisma.user.count()) === 0;
  const user = await prisma.user.create({
    data: {
      name: body.name,
      email: body.email,
      passwordHash: await hashPassword(body.password),
      timezone: body.timezone && isValidTimezone(body.timezone) ? body.timezone : DEFAULT_TZ,
      role: isFirst || admins.includes(body.email) ? "ADMIN" : "USER",
    },
  });
  await sendVerificationEmail(user);
  await createSession(user.id, { ip, userAgent: req.headers.get("user-agent") });
  await audit("auth.register", { userId: user.id, ip });
  return { ok: true, verifyEmail: true, user: toSafeUser(user) };
});
