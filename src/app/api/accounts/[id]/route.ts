import { z } from "zod";
import { prisma } from "@/lib/db";
import { handler, parseJson } from "@/lib/http";
import { requireUser } from "@/lib/auth/session";
import { conflict, notFound } from "@/lib/errors";
import { LIMIT_BOUNDS } from "@/lib/safety/limits";
import { getAdapter } from "@/lib/platforms";
import { decryptSecret } from "@/lib/crypto";
import { resumeAccountPosts } from "@/lib/services/accounts";
import { audit } from "@/lib/audit";

type P = { id: string };

async function owned(userId: string, id: string) {
  const a = await prisma.socialAccount.findFirst({ where: { id, userId, status: { not: "DISCONNECTED" } } });
  if (!a) throw notFound("Account not found");
  return a;
}

const patch = z.object({
  dailyLimit: z.number().int().min(LIMIT_BOUNDS.daily[0]).max(LIMIT_BOUNDS.daily[1]).nullable().optional(),
  weeklyLimit: z.number().int().min(LIMIT_BOUNDS.weekly[0]).max(LIMIT_BOUNDS.weekly[1]).nullable().optional(),
  minIntervalMinutes: z.number().int().min(LIMIT_BOUNDS.interval[0]).max(LIMIT_BOUNDS.interval[1]).nullable().optional(),
  status: z.enum(["ACTIVE", "PAUSED"]).optional(),
});

export const PATCH = handler<P>(async (req, { id }) => {
  const { user } = await requireUser();
  const acc = await owned(user.id, id);
  const body = await parseJson(req, patch);
  if (body.status === "ACTIVE" && acc.status === "NEEDS_REAUTH") throw conflict("Reconnect this account to resume it");
  const updated = await prisma.socialAccount.update({
    where: { id },
    data: { ...body, ...(body.status === "ACTIVE" ? { consecutiveFailures: 0, statusReason: null } : body.status === "PAUSED" ? { statusReason: "Paused by you" } : {}) },
  });
  let resumed = 0;
  if (body.status === "ACTIVE" && acc.status !== "ACTIVE") resumed = await resumeAccountPosts(id);
  if (body.status === "PAUSED")
    await prisma.post.updateMany({ where: { socialAccountId: id, status: "SCHEDULED", lockedBy: null }, data: { status: "PAUSED", pausedFromStatus: "SCHEDULED", lastError: "Account paused" } });
  await audit("account.update", { userId: user.id, targetType: "social_account", targetId: id, meta: body });
  return { account: { ...updated, accessTokenEnc: undefined, refreshTokenEnc: undefined }, resumed };
});

/** Disconnect: revoke tokens where the platform supports it, wipe them, cancel upcoming posts. History is kept. */
export const DELETE = handler<P>(async (_req, { id }) => {
  const { user } = await requireUser();
  const acc = await owned(user.id, id);
  const busy = await prisma.post.count({ where: { socialAccountId: id, status: { in: ["PROCESSING", "PUBLISHING"] } } });
  if (busy) throw conflict("A post is being published to this account right now. Try again shortly.");
  const adapter = getAdapter(acc.platform);
  let revoked = false;
  if (adapter.revoke) {
    try {
      await adapter.revoke({ accessToken: decryptSecret(acc.accessTokenEnc), refreshToken: acc.refreshTokenEnc ? decryptSecret(acc.refreshTokenEnc) : null });
      revoked = true;
    } catch (err) {
      console.warn("[accounts] revoke failed", (err as Error).message);
    }
  }
  const cancelled = await prisma.post.updateMany({
    where: { socialAccountId: id, status: { in: ["DRAFT", "AWAITING_APPROVAL", "SCHEDULED", "PAUSED"] } },
    data: { status: "CANCELLED", lastError: "Account disconnected" },
  });
  await prisma.socialAccount.update({
    where: { id },
    data: { status: "DISCONNECTED", accessTokenEnc: "", refreshTokenEnc: null, tokenExpiresAt: null, statusReason: "Disconnected by you" },
  });
  await audit("account.disconnect", { userId: user.id, targetType: "social_account", targetId: id, meta: { platform: acc.platform, revoked } });
  return {
    ok: true,
    revoked,
    cancelled: cancelled.count,
    note: revoked ? null : `${adapter.label} does not offer token revocation via API. You can also remove SocialLane's access in your ${adapter.label} account settings.`,
  };
});
