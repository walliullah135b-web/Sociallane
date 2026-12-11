import type { EmailTokenType } from "@prisma/client";
import { prisma } from "../db";
import { randomToken, sha256 } from "../crypto";
import { env } from "../env";
import { sendEmail } from "../email";

const TTL: Record<EmailTokenType, number> = { VERIFY_EMAIL: 24 * 3600_000, RESET_PASSWORD: 3600_000 };

export async function issueEmailToken(userId: string, type: EmailTokenType): Promise<string> {
  // Invalidate earlier unused tokens of the same type.
  await prisma.emailToken.updateMany({ where: { userId, type, usedAt: null }, data: { usedAt: new Date() } });
  const token = randomToken(32);
  await prisma.emailToken.create({ data: { userId, type, tokenHash: sha256(token), expiresAt: new Date(Date.now() + TTL[type]) } });
  return token;
}

/** Single-use: returns the userId and marks the token used, or null if invalid/expired. */
export async function consumeEmailToken(token: string, type: EmailTokenType): Promise<string | null> {
  if (!token || token.length > 100) return null;
  const rec = await prisma.emailToken.findUnique({ where: { tokenHash: sha256(token) } });
  if (!rec || rec.type !== type || rec.usedAt || rec.expiresAt < new Date()) return null;
  const r = await prisma.emailToken.updateMany({ where: { id: rec.id, usedAt: null }, data: { usedAt: new Date() } });
  return r.count ? rec.userId : null;
}

export async function sendVerificationEmail(user: { id: string; email: string; name: string }) {
  const token = await issueEmailToken(user.id, "VERIFY_EMAIL");
  await sendEmail(user.email, "Verify your SocialLane email", `Hi ${user.name},\n\nPlease confirm your email address to start using SocialLane. The link is valid for 24 hours.`, {
    label: "Verify email",
    url: `${env().APP_URL}/api/auth/verify?token=${token}`,
  });
}

export async function sendResetEmail(user: { id: string; email: string; name: string }) {
  const token = await issueEmailToken(user.id, "RESET_PASSWORD");
  await sendEmail(user.email, "Reset your SocialLane password", `Hi ${user.name},\n\nSomeone (hopefully you) asked to reset your password. The link is valid for 1 hour. If this wasn't you, ignore this email.`, {
    label: "Reset password",
    url: `${env().APP_URL}/reset-password?token=${token}`,
  });
}
