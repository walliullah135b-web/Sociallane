import { prisma } from "../db";
import { storage } from "../storage";
import { getAdapter } from "../platforms";
import { decryptSecret } from "../crypto";
import { notify } from "../notifications";
import { getFreshAccessToken, markNeedsReauth } from "../services/accounts";
import { PublishError } from "../publishing/errors";
import { cleanupRateLimits } from "../ratelimit";
import { formatInTz } from "../time";

/** Remind users about posts going out soon, and about posts due soon that still need approval. */
export async function sendReminders(now = new Date()) {
  const soon = await prisma.post.findMany({
    where: { status: "SCHEDULED", reminderSentAt: null, scheduledAt: { gt: now, lte: new Date(now.getTime() + 60 * 60_000) } },
    include: { socialAccount: true, user: true },
    take: 200,
  });
  for (const p of soon) {
    await notify(p.userId, {
      type: "post_upcoming",
      title: "Post going out soon",
      body: `"${p.title || p.caption.slice(0, 60) || "Untitled"}" publishes to ${p.socialAccount.displayName} at ${formatInTz(p.scheduledAt, p.user.timezone, "HH:mm")}.`,
      link: `/calendar`,
      dedupeKey: `upcoming:${p.id}`,
    });
    await prisma.post.update({ where: { id: p.id }, data: { reminderSentAt: now } });
  }
  const unapproved = await prisma.post.findMany({
    where: { status: "AWAITING_APPROVAL", scheduledAt: { gt: now, lte: new Date(now.getTime() + 24 * 3600_000) } },
    select: { id: true, userId: true, title: true, caption: true },
    take: 200,
  });
  for (const p of unapproved) {
    await notify(p.userId, {
      type: "approval_needed",
      title: "Approval needed within 24 hours",
      body: `"${p.title || p.caption.slice(0, 60) || "Untitled"}" won't be published unless you approve it.`,
      link: `/queue?status=AWAITING_APPROVAL`,
      dedupeKey: `approve-soon:${p.id}`,
    });
  }
}

/**
 * Daily account health check: refresh long-lived tokens before they expire
 * and detect revoked permissions early (before a scheduled post fails).
 */
export async function checkAccountHealth(now = new Date()) {
  const accounts = await prisma.socialAccount.findMany({
    where: { status: "ACTIVE", OR: [{ lastCheckedAt: null }, { lastCheckedAt: { lt: new Date(now.getTime() - 20 * 3600_000) } }] },
    take: 100,
  });
  for (const acc of accounts) {
    const adapter = getAdapter(acc.platform);
    try {
      // Instagram long-lived tokens must be refreshed before their 60 days run out.
      const forceRefresh = acc.platform === "INSTAGRAM" && acc.tokenExpiresAt && acc.tokenExpiresAt.getTime() - now.getTime() < 10 * 24 * 3600_000;
      const { token } = await getFreshAccessToken(acc.id, { force: Boolean(forceRefresh) });
      if (adapter.healthCheck && !adapter.metricsCostMoney) await adapter.healthCheck({ accessToken: token, externalId: acc.externalId });
      if (acc.refreshExpiresAt && acc.refreshExpiresAt.getTime() - now.getTime() < 7 * 24 * 3600_000) {
        await notify(acc.userId, {
          type: "token_expired",
          title: `${adapter.label} connection expires soon`,
          body: `Reconnect "${acc.displayName}" within a week to keep scheduled posts working.`,
          link: "/accounts",
          dedupeKey: `refresh-expiring:${acc.id}:${acc.refreshExpiresAt.toISOString().slice(0, 10)}`,
        });
      }
      await prisma.socialAccount.update({ where: { id: acc.id }, data: { lastCheckedAt: now } });
    } catch (err) {
      if (err instanceof PublishError && err.kind === "AUTH") await markNeedsReauth(acc, err.message);
      else {
        console.warn(`[health] ${acc.platform} ${acc.id}: ${(err as Error).message}`);
        await prisma.socialAccount.update({ where: { id: acc.id }, data: { lastCheckedAt: now } });
        if (err instanceof PublishError && err.kind === "PERMANENT")
          await notify(acc.userId, {
            type: "platform_error",
            title: `${adapter.label} reported a problem`,
            body: `Checking "${acc.displayName}" failed: ${err.message}`,
            link: "/accounts",
            dedupeKey: `health:${acc.id}:${now.toISOString().slice(0, 10)}`,
          });
      }
    }
  }
}

/** Refresh analytics for recent posts on platforms where reads are free. */
export async function refreshMetrics(now = new Date(), opts: { postIds?: string[]; includePaid?: boolean } = {}) {
  const posts = await prisma.post.findMany({
    where: {
      status: "PUBLISHED",
      remoteId: { not: null },
      ...(opts.postIds ? { id: { in: opts.postIds } } : { publishedAt: { gt: new Date(now.getTime() - 30 * 24 * 3600_000) } }),
    },
    include: { socialAccount: true, metrics: { orderBy: { fetchedAt: "desc" }, take: 1 } },
    take: 300,
  });
  let updated = 0;
  for (const p of posts) {
    const adapter = getAdapter(p.platform);
    if (!adapter.fetchMetrics || p.socialAccount.status !== "ACTIVE") continue;
    if (adapter.metricsCostMoney && !opts.includePaid) continue;
    if (!opts.postIds && p.metrics[0] && now.getTime() - p.metrics[0].fetchedAt.getTime() < 20 * 3600_000) continue;
    try {
      const token = p.socialAccount.tokenExpiresAt && p.socialAccount.tokenExpiresAt < now
        ? (await getFreshAccessToken(p.socialAccountId)).token
        : decryptSecret(p.socialAccount.accessTokenEnc);
      const m = await adapter.fetchMetrics({ accessToken: token, externalId: p.socialAccount.externalId, remoteId: p.remoteId!, scopes: p.socialAccount.scopes });
      if (!m) continue;
      await prisma.metricSnapshot.create({ data: { postId: p.id, views: m.views ?? null, likes: m.likes ?? null, comments: m.comments ?? null, shares: m.shares ?? null, source: "platform" } });
      updated++;
    } catch (err) {
      console.warn(`[metrics] ${p.platform} post ${p.id}: ${(err as Error).message}`);
    }
  }
  return updated;
}

/** Remove expired auth artefacts and abandoned uploads. */
export async function cleanup(now = new Date()) {
  await prisma.session.deleteMany({ where: { expiresAt: { lt: now } } });
  await prisma.emailToken.deleteMany({ where: { expiresAt: { lt: new Date(now.getTime() - 7 * 24 * 3600_000) } } });
  await prisma.oAuthState.deleteMany({ where: { expiresAt: { lt: now } } });
  await cleanupRateLimits();
  await prisma.job.deleteMany({ where: { status: { in: ["DONE"] }, updatedAt: { lt: new Date(now.getTime() - 7 * 24 * 3600_000) } } });
  await prisma.notification.deleteMany({ where: { readAt: { not: null }, createdAt: { lt: new Date(now.getTime() - 90 * 24 * 3600_000) } } });

  // Uploads that never completed within 24h: abort multipart uploads and delete partial files.
  const stale = await prisma.video.findMany({ where: { status: "UPLOADING", updatedAt: { lt: new Date(now.getTime() - 24 * 3600_000) } }, take: 100 });
  for (const v of stale) {
    await storage().abortUpload(v.storageKey, v.uploadId ?? undefined).catch(() => {});
    await prisma.video.delete({ where: { id: v.id } }).catch(() => {});
  }
  const pendingReplacements = await prisma.video.findMany({ where: { pendingStorageKey: { not: null }, updatedAt: { lt: new Date(now.getTime() - 24 * 3600_000) } }, take: 100 });
  for (const v of pendingReplacements) {
    await storage().abortUpload(v.pendingStorageKey!, v.uploadId ?? undefined).catch(() => {});
    await prisma.video.update({ where: { id: v.id }, data: { pendingStorageKey: null, uploadId: null, statusReason: null } });
  }
}
