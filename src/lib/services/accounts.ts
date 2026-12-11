import type { Prisma, SocialAccount, User } from "@prisma/client";
import { prisma } from "../db";
import { decryptSecret, encryptSecret } from "../crypto";
import { getAdapter } from "../platforms";
import type { TokenSet } from "../platforms/types";
import { authError, PublishError } from "../publishing/errors";
import { notify } from "../notifications";
import type { LimitPolicy } from "../safety/limits";

const REFRESH_SKEW_MS = 5 * 60_000;

export function tokenData(t: TokenSet): Prisma.SocialAccountUpdateInput {
  return {
    accessTokenEnc: encryptSecret(t.accessToken),
    refreshTokenEnc: t.refreshToken ? encryptSecret(t.refreshToken) : t.refreshToken === null ? null : undefined,
    tokenExpiresAt: t.expiresAt ?? null,
    refreshExpiresAt: t.refreshExpiresAt ?? undefined,
    scopes: t.scopes.length ? t.scopes : undefined,
  };
}

/**
 * Returns a valid access token, refreshing it if it is about to expire.
 * The row is locked (SELECT ... FOR UPDATE) so two workers never refresh at
 * the same time — required for platforms that rotate refresh tokens (X, TikTok).
 */
export async function getFreshAccessToken(accountId: string, opts: { force?: boolean } = {}): Promise<{ token: string; account: SocialAccount }> {
  return prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM "SocialAccount" WHERE id = ${accountId} FOR UPDATE`;
      const acc = await tx.socialAccount.findUniqueOrThrow({ where: { id: accountId } });
      const expiring = acc.tokenExpiresAt && acc.tokenExpiresAt.getTime() < Date.now() + REFRESH_SKEW_MS;
      const adapter = getAdapter(acc.platform);
      if (!(opts.force || expiring)) return { token: decryptSecret(acc.accessTokenEnc), account: acc };
      if (!adapter.refresh) {
        if (expiring) throw authError(`${adapter.label} access expired; please reconnect the account`, "token_expired");
        return { token: decryptSecret(acc.accessTokenEnc), account: acc };
      }
      const fresh = await adapter.refresh({
        accessToken: decryptSecret(acc.accessTokenEnc),
        refreshToken: acc.refreshTokenEnc ? decryptSecret(acc.refreshTokenEnc) : null,
      });
      const updated = await tx.socialAccount.update({ where: { id: acc.id }, data: tokenData(fresh) });
      return { token: fresh.accessToken, account: updated };
    },
    { timeout: 60_000, maxWait: 30_000 },
  );
}

/** Marks an account as needing reconnection and pauses its upcoming posts. */
export async function markNeedsReauth(account: Pick<SocialAccount, "id" | "userId" | "platform" | "displayName">, reason: string) {
  await prisma.socialAccount.update({ where: { id: account.id }, data: { status: "NEEDS_REAUTH", statusReason: reason.slice(0, 500) } });
  const paused = await pauseAccountPosts(account.id, `Account needs to be reconnected: ${reason}`);
  await notify(account.userId, {
    type: "token_expired",
    title: `Reconnect your ${account.platform.toLowerCase()} account`,
    body: `SocialLane can no longer publish to "${account.displayName}": ${reason}\n${paused} scheduled post(s) were paused and will resume after you reconnect.`,
    link: "/accounts",
    dedupeKey: `reauth:${account.id}:${new Date().toISOString().slice(0, 10)}`,
  });
}

export async function pauseAccountPosts(accountId: string, reason: string): Promise<number> {
  const r = await prisma.post.updateMany({
    where: { socialAccountId: accountId, status: { in: ["SCHEDULED", "AWAITING_APPROVAL"] }, lockedBy: null },
    data: { status: "PAUSED", pausedFromStatus: "SCHEDULED", lastError: reason.slice(0, 1000) },
  });
  return r.count;
}

/** After a successful reconnect: resume posts paused because of the account (future ones only). */
export async function resumeAccountPosts(accountId: string): Promise<number> {
  const r = await prisma.post.updateMany({
    where: { socialAccountId: accountId, status: "PAUSED", pausedFromStatus: "SCHEDULED", scheduledAt: { gt: new Date() }, approvedAt: { not: null } },
    data: { status: "SCHEDULED", pausedFromStatus: null, lastError: null },
  });
  return r.count;
}

export function policyFor(acc: SocialAccount, user: Pick<User, "defaultDailyLimit" | "defaultWeeklyLimit" | "defaultMinInterval">): LimitPolicy {
  return {
    platform: acc.platform,
    dailyLimit: acc.dailyLimit ?? user.defaultDailyLimit,
    weeklyLimit: acc.weeklyLimit ?? user.defaultWeeklyLimit,
    minIntervalMinutes: acc.minIntervalMinutes ?? user.defaultMinInterval,
  };
}

export function isAuthError(e: unknown): e is PublishError {
  return e instanceof PublishError && e.kind === "AUTH";
}
