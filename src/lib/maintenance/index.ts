import { prisma } from "../db";
import { storage } from "../storage";
import { getAdapter } from "../platforms";
import { decryptSecret } from "../crypto";
import { notify } from "../notifications";
import { getFreshAccessToken, markNeedsReauth } from "../services/accounts";
import { PublishError } from "../publishing/errors";
import { cleanupRateLimits } from "../ratelimit";
import { formatInTz } from "../time";
import { env } from "../env";
import { diskStatus } from "../storage/disk";
import { readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const ACTIVE_POST_STATUSES = ["DRAFT", "AWAITING_APPROVAL", "SCHEDULED", "PROCESSING", "PUBLISHING", "PAUSED"] as const;

/**
 * Retention for the single-VM setup: once every post that uses a video has finished
 * (published, failed or cancelled) more than VIDEO_RETENTION_DAYS ago, the video file
 * and thumbnail are deleted to free disk space. The record, post history, links and
 * analytics are kept. Videos that were never scheduled are left alone.
 */
export async function applyRetention(now = new Date()) {
  const days = env().VIDEO_RETENTION_DAYS;
  if (!days) return 0;
  const cutoff = new Date(now.getTime() - days * 24 * 3600_000);
  const candidates = await prisma.video.findMany({
    where: {
      deletedAt: null,
      status: { in: ["READY", "FAILED"] },
      posts: { some: {}, none: { OR: [{ status: { in: [...ACTIVE_POST_STATUSES] } }, { updatedAt: { gte: cutoff } }] } },
    },
    select: { id: true, userId: true, title: true, storageKey: true, thumbnailKey: true, pendingStorageKey: true },
    take: 200,
  });
  const perUser = new Map<string, number>();
  for (const v of candidates) {
    // Claim first, so a concurrent edit (e.g. a new post) can't race with the delete.
    const claimed = await prisma.video.updateMany({
      where: { id: v.id, deletedAt: null, posts: { none: { status: { in: [...ACTIVE_POST_STATUSES] } } } },
      data: { deletedAt: now, statusReason: `File removed automatically ${days} days after its last post (storage retention)` },
    });
    if (!claimed.count) continue;
    for (const key of [v.storageKey, v.thumbnailKey, v.pendingStorageKey]) if (key) await storage().delete(key).catch(() => {});
    await prisma.auditLog.create({ data: { userId: v.userId, action: "video.retention_deleted", targetType: "video", targetId: v.id, meta: { days } } });
    perUser.set(v.userId, (perUser.get(v.userId) ?? 0) + 1);
  }
  for (const [userId, count] of perUser)
    await notify(userId, {
      type: "storage_cleanup",
      title: "Old video files removed",
      body: `${count} video file${count === 1 ? " was" : "s were"} deleted because all their posts finished more than ${days} days ago. Post history and analytics are kept.`,
      link: "/library",
      dedupeKey: `retention:${userId}:${now.toISOString().slice(0, 10)}`,
    });
  return candidates.length;
}

/** Remove temporary files left behind by crashed jobs or abandoned chunked uploads. */
export async function cleanupTempFiles(now = new Date()) {
  const olderThan = (ms: number) => now.getTime() - ms;
  const sweep = async (dir: string, match: (name: string) => boolean, ageMs: number) => {
    const names = await readdir(dir).catch(() => [] as string[]);
    for (const name of names.filter(match)) {
      const p = path.join(dir, name);
      const st = await stat(p).catch(() => null);
      if (st && st.mtimeMs < olderThan(ageMs)) await rm(p, { recursive: true, force: true }).catch(() => {});
    }
  };
  await sweep(tmpdir(), (n) => /^sl-(probe|ai|pub)-/.test(n), 24 * 3600_000);
  if (env().STORAGE_DRIVER === "local") await sweep(path.join(path.resolve(env().LOCAL_STORAGE_DIR), ".parts"), () => true, 48 * 3600_000);
}

/** Warn administrators before the disk fills up (uploads are refused below the reserve). */
export async function checkDisk(now = new Date()) {
  if (env().STORAGE_DRIVER !== "local") return;
  const d = await diskStatus();
  if (d.freeBytes > d.reserveBytes * 2) return;
  const admins = await prisma.user.findMany({ where: { role: "ADMIN" }, select: { id: true } });
  const gb = (b: number) => (b / 1024 **3).toFixed(1);
  for (const a of admins)
    await notify(a.id, {
      type: "disk_low",
      title: "Server disk space is low",
      body: `${gb(d.freeBytes)} GB free of ${gb(d.totalBytes)} GB. Uploads stop when less than ${gb(d.reserveBytes)} GB is free.`,
      link: "/admin",
      dedupeKey: `disk-low:${now.toISOString().slice(0, 10)}`,
    });
}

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
  await applyRetention(now).catch((err) => console.error("[cleanup] retention failed", err));
  await cleanupTempFiles(now).catch(() => {});
  await checkDisk(now).catch((err) => console.error("[cleanup] disk check failed", err));

  const pendingReplacements = await prisma.video.findMany({ where: { pendingStorageKey: { not: null }, updatedAt: { lt: new Date(now.getTime() - 24 * 3600_000) } }, take: 100 });
  for (const v of pendingReplacements) {
    await storage().abortUpload(v.pendingStorageKey!, v.uploadId ?? undefined).catch(() => {});
    await prisma.video.update({ where: { id: v.id }, data: { pendingStorageKey: null, uploadId: null, statusReason: null } });
  }
}
