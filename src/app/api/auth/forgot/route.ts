import { z } from "zod";
import { prisma } from "@/lib/db";
import { handler, parseJson, clientIp } from "@/lib/http";
import { rateLimit } from "@/lib/ratelimit";
import { sendResetEmail } from "@/lib/auth/tokens";
import { audit } from "@/lib/audit";

const schema = z.object({ email: z.string().trim().toLowerCase().max(254) });

export const POST = handler(async (req) => {
  const ip = clientIp(req);
  await rateLimit(`forgot:${ip}`, 10, 3600);
  const { email } = await parseJson(req, schema);
  await rateLimit(`forgot:email:${email}`, 3, 3600);
  const user = await prisma.user.findUnique({ where: { email } });
  if (user) {
    await sendResetEmail(user);
    await audit("auth.reset_requested", { userId: user.id, ip });
  }
  // Same response either way: no account enumeration.
  return { ok: true };
});
