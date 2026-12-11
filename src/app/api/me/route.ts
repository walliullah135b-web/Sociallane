import { z } from "zod";
import { prisma } from "@/lib/db";
import { handler, parseJson } from "@/lib/http";
import { destroySession, requireUser, toSafeUser } from "@/lib/auth/session";
import { verifyPassword } from "@/lib/auth/password";
import { isValidTimezone } from "@/lib/time";
import { badRequest } from "@/lib/errors";
import { LIMIT_BOUNDS } from "@/lib/safety/limits";
import { storage } from "@/lib/storage";
import { getAdapter } from "@/lib/platforms";
import { decryptSecret } from "@/lib/crypto";
import { audit } from "@/lib/audit";

export const GET = handler(async () => {
  const { user } = await requireUser({ verified: false });
  return { user: toSafeUser(user) };
});

const patch = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  timezone: z.string().max(64).refine(isValidTimezone, "Unknown timezone").optional(),
  approvalMode: z.enum(["MANUAL", "BATCH"]).optional(),
  emailNotifications: z.boolean().optional(),
  defaultDailyLimit: z.number().int().min(LIMIT_BOUNDS.daily[0]).max(LIMIT_BOUNDS.daily[1]).optional(),
  defaultWeeklyLimit: z.number().int().min(LIMIT_BOUNDS.weekly[0]).max(LIMIT_BOUNDS.weekly[1]).optional(),
  defaultMinInterval: z.number().int().min(LIMIT_BOUNDS.interval[0]).max(LIMIT_BOUNDS.interval[1]).optional(),
});

export const PATCH = handler(async (req) => {
  const { user } = await requireUser({ verified: false });
  const body = await parseJson(req, patch);
  const updated = await prisma.user.update({ where: { id: user.id }, data: body });
  await audit("settings.update", { userId: user.id, meta: Object.keys(body) });
  return { user: toSafeUser(updated) };
});

export const DELETE = handler(async (req) => {
  const { user } = await requireUser({ verified: false });
  const { password } = await parseJson(req, z.object({ password: z.string().max(200) }));
  if (!(await verifyPassword(user.passwordHash, password))) throw badRequest("Password is incorrect");
  const busy = await prisma.post.count({ where: { userId: user.id, status: { in: ["PROCESSING", "PUBLISHING"] } } });
  if (busy) throw badRequest("A post is being published right now. Try again in a few minutes.");

  // Revoke platform access where supported (best effort), then delete files and data.
  const accounts = await prisma.socialAccount.findMany({ where: { userId: user.id, status: { not: "DISCONNECTED" } } });
  for (const a of accounts) {
    const adapter = getAdapter(a.platform);
    await adapter.revoke?.({ accessToken: decryptSecret(a.accessTokenEnc), refreshToken: a.refreshTokenEnc ? decryptSecret(a.refreshTokenEnc) : null }).catch(() => {});
  }
  const videos = await prisma.video.findMany({ where: { userId: user.id } });
  for (const v of videos) {
    for (const k of [v.storageKey, v.thumbnailKey, v.pendingStorageKey]) if (k) await storage().delete(k).catch(() => {});
  }
  await audit("account.delete", { userId: null, meta: { deletedUserId: user.id } });
  await destroySession();
  await prisma.user.delete({ where: { id: user.id } });
  return { ok: true };
});
