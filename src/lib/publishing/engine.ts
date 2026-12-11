import type { Post, PostStatus, Prisma, SocialAccount, User, Video } from "@prisma/client";
import path from "node:path";
import { prisma } from "../db";
import { storage } from "../storage";
import { getAdapter } from "../platforms";
import type { PublishContext, PublishOutcome } from "../platforms/types";
import { notify } from "../notifications";
import { validateVideoForPlatform } from "../video/specs";
import { lintContent } from "../safety/content";
import { getFreshAccessToken, markNeedsReauth, pauseAccountPosts, policyFor } from "../services/accounts";
import { backoffMs, PublishError, toPublishError } from "./errors";

/**
 * The publishing engine. Posts live in Postgres and *are* the queue:
 *
 *   SCHEDULED --(due, claimed)--> PROCESSING --(pre-checks ok)--> PUBLISHING --(confirmed)--> PUBLISHED
 *                                     |                              |
 *                                     +--> PAUSED / FAILED           +--> (waiting for platform) PUBLISHING
 *
 * Reliability properties:
 *  - Claiming uses FOR UPDATE SKIP LOCKED + a lease, so N workers never process the same post.
 *  - A crashed worker's lease expires and another worker resumes from the saved checkpoints.
 *  - A post is marked PUBLISHED only after the platform confirms it.
 *  - The final "create post" request is guarded: if its outcome is unknown, the post is failed with
 *    UNKNOWN_OUTCOME and never retried automatically (no duplicate posts).
 */
export const LEASE_MS = 15 * 60_000;
const HEARTBEAT_MS = 2 * 60_000;
const MAX_CONFIRM_WAIT_MS = 6 * 3600_000;
const MAX_STATUS_ERRORS = 20;
const ACCOUNT_FAILURE_PAUSE_THRESHOLD = 3;

export function missedGraceMs() {
  return Number(process.env.MISSED_GRACE_HOURS ?? 6) * 3600_000;
}

type FullPost = Post & { video: Video; socialAccount: SocialAccount; user: User };

export async function claimDuePosts(workerId: string, limit: number): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    UPDATE "Post" SET "lockedBy" = ${workerId}, "lockedUntil" = now() + make_interval(secs => ${LEASE_MS / 1000})
    WHERE id IN (
      SELECT id FROM "Post"
      WHERE ("lockedUntil" IS NULL OR "lockedUntil" < now())
        AND (
          ("status" = 'SCHEDULED' AND "scheduledAt" <= now() AND ("nextAttemptAt" IS NULL OR "nextAttemptAt" <= now()))
          OR ("status" = 'PUBLISHING' AND ("nextAttemptAt" IS NULL OR "nextAttemptAt" <= now()))
          OR ("status" = 'PROCESSING')
        )
      ORDER BY "scheduledAt" ASC
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    )
    RETURNING id`;
  return rows.map((r) => r.id);
}

async function log(postId: string, level: "info" | "warn" | "error", event: string, message: string, data?: Prisma.InputJsonValue) {
  await prisma.publishLog.create({ data: { postId, level, event, message: message.slice(0, 2000), data } });
}

async function release(postId: string, workerId: string, data: Prisma.PostUpdateManyMutationInput) {
  await prisma.post.updateMany({ where: { id: postId, lockedBy: workerId }, data: { ...data, lockedBy: null, lockedUntil: null } });
}

type PreCheck =
  | { action: "ok" }
  | { action: "await_approval" }
  | { action: "pause"; reason: string }
  | { action: "fail"; reason: string }
  | { action: "defer"; until: Date; reason: string };

/** Safety and compliance checks re-run immediately before publishing (defence in depth). */
export async function preflight(post: FullPost, now = new Date()): Promise<PreCheck> {
  const { user, socialAccount: acc, video } = post;
  if (!post.approvedAt) return { action: "await_approval" };
  if (user.publishingPaused) return { action: "pause", reason: "Publishing is paused for your workspace" };
  if (acc.status !== "ACTIVE") return { action: "pause", reason: `Account is ${acc.status.toLowerCase().replace("_", " ")}${acc.statusReason ? `: ${acc.statusReason}` : ""}` };
  if (video.status === "PROCESSING" || video.status === "UPLOADING") return { action: "defer", until: new Date(now.getTime() + 5 * 60_000), reason: "Video is still being processed" };
  if (video.status !== "READY") return { action: "fail", reason: `Video is not usable: ${video.statusReason ?? video.status}` };
  if (video.deletedAt || !(await storage().head(video.storageKey)))
    return { action: "fail", reason: "The video file is missing from storage (deleted, or not included in a server restore). Upload the video again and create a new post." };
  if (post.attempts === 0 && now.getTime() - post.scheduledAt.getTime() > missedGraceMs())
    return {
      action: "pause",
      reason: `Missed its scheduled time by more than ${missedGraceMs() / 3600_000}h (publishing was unavailable). Not published automatically. Reschedule it to publish.`,
    };

  const v = validateVideoForPlatform(post.platform, {
    sizeBytes: Number(video.sizeBytes),
    durationSec: video.durationSec,
    width: video.width,
    height: video.height,
    fps: video.fps,
    ext: path.extname(video.originalFilename).slice(1) || "mp4",
  });
  const c = lintContent(post.platform, post);
  const errors = [...v.errors, ...c.errors];
  if (errors.length) return { action: "fail", reason: `Validation failed: ${errors.join("; ")}` };

  // Never upload the same content to the same account twice.
  const dup = await prisma.post.findFirst({
    where: {
      id: { not: post.id },
      socialAccountId: acc.id,
      status: { in: ["PUBLISHED", "PUBLISHING"] },
      OR: [{ videoId: video.id }, ...(video.sha256 ? [{ video: { sha256: video.sha256 } }] : [])],
    },
    select: { id: true },
  });
  if (dup) return { action: "fail", reason: "This video was already published to this account. Duplicate publishing is blocked." };

  // Pacing: never burst posts on one account, even after an outage left several posts overdue.
  const policy = policyFor(acc, user);
  const recent = await prisma.post.findMany({
    where: {
      socialAccountId: acc.id,
      id: { not: post.id },
      OR: [{ status: "PUBLISHED", publishedAt: { gt: new Date(now.getTime() - 24 * 3600_000) } }, { status: "PUBLISHING" }],
    },
    select: { publishedAt: true, lastAttemptAt: true },
  });
  const times = recent.map((r) => (r.publishedAt ?? r.lastAttemptAt ?? now).getTime()).sort((a, b) => b - a);
  const gap = policy.minIntervalMinutes * 60_000;
  if (times.length && now.getTime() - times[0] < gap)
    return { action: "defer", until: new Date(times[0] + gap), reason: `Waiting ${policy.minIntervalMinutes} min after the previous post on this account` };
  if (times.length >= policy.dailyLimit) {
    const oldest = times[policy.dailyLimit - 1];
    return { action: "defer", until: new Date(oldest + 24 * 3600_000), reason: `Daily limit of ${policy.dailyLimit} posts reached for this account` };
  }
  return { action: "ok" };
}

function buildContext(post: FullPost, token: string, account: SocialAccount): PublishContext {
  let state = { ...((post.remoteState as Record<string, unknown>) ?? {}) };
  return {
    post: {
      id: post.id,
      title: post.title,
      caption: post.caption,
      description: post.description,
      hashtags: post.hashtags,
      options: (post.options as Record<string, unknown>) ?? {},
      idempotencyKey: post.idempotencyKey,
    },
    video: {
      storageKey: post.video.storageKey,
      thumbnailKey: post.video.thumbnailKey,
      sizeBytes: Number(post.video.sizeBytes),
      mimeType: post.video.mimeType,
      durationSec: post.video.durationSec,
      width: post.video.width,
      height: post.video.height,
    },
    account: { externalId: account.externalId, username: account.username, accessToken: token, meta: (account.meta as Record<string, unknown>) ?? {} },
    get state() {
      return state;
    },
    async saveState(patch) {
      state = { ...state, ...patch };
      for (const [k, v] of Object.entries(state)) if (v === null || v === undefined) delete state[k];
      await prisma.post.update({ where: { id: post.id }, data: { remoteState: state as Prisma.InputJsonValue } });
    },
    async log(event, message, data) {
      await log(post.id, "info", event, message, data as Prisma.InputJsonValue);
    },
    async readRange(start, end) {
      const stream = await storage().readStream(post.video.storageKey, { start, end });
      const chunks: Buffer[] = [];
      for await (const c of stream) chunks.push(Buffer.from(c));
      const buf = Buffer.concat(chunks);
      if (buf.length !== end - start + 1) throw new PublishError("TRANSIENT", `Storage returned ${buf.length} bytes, expected ${end - start + 1}`);
      return buf;
    },
    async publicVideoUrl(ttl) {
      return storage().readUrl(post.video.storageKey, ttl, { contentType: post.video.mimeType });
    },
    async readThumbnail() {
      if (!post.video.thumbnailKey) return null;
      const s = await storage().readStream(post.video.thumbnailKey);
      const chunks: Buffer[] = [];
      for await (const c of s) chunks.push(Buffer.from(c));
      return Buffer.concat(chunks);
    },
  };
}

/** Process one claimed post. Never throws: every outcome is persisted on the post. */
export async function processPost(postId: string, workerId: string): Promise<PostStatus | null> {
  const post = await prisma.post.findUnique({ where: { id: postId }, include: { video: true, socialAccount: true, user: true } });
  if (!post || post.lockedBy !== workerId) return null;

  const heartbeat = setInterval(() => {
    prisma.post
      .updateMany({ where: { id: postId, lockedBy: workerId }, data: { lockedUntil: new Date(Date.now() + LEASE_MS) } })
      .catch((e) => console.error("[engine] heartbeat failed", e));
  }, HEARTBEAT_MS);

  const statusPhase = post.status === "PUBLISHING" && Boolean((post.remoteState as any)?.awaitingConfirmation);
  try {
    if (!statusPhase && (post.status === "SCHEDULED" || post.status === "PROCESSING")) {
      const pre = await preflight(post);
      switch (pre.action) {
        case "await_approval":
          await release(postId, workerId, { status: "AWAITING_APPROVAL" });
          await log(postId, "warn", "needs_approval", "Post reached its time without approval and was not published");
          await notify(post.userId, {
            type: "approval_needed",
            title: "A post needs your approval",
            body: `"${post.title || post.caption.slice(0, 60) || "Untitled"}" was due but is not approved, so it was not published.`,
            link: `/queue?status=AWAITING_APPROVAL`,
            dedupeKey: `approval:${postId}`,
          });
          return "AWAITING_APPROVAL";
        case "pause":
          await release(postId, workerId, { status: "PAUSED", pausedFromStatus: "SCHEDULED", lastError: pre.reason });
          await log(postId, "warn", "paused", pre.reason);
          return "PAUSED";
        case "fail":
          await release(postId, workerId, { status: "FAILED", errorKind: "PERMANENT", lastError: pre.reason, lastErrorCode: "preflight" });
          await log(postId, "error", "preflight_failed", pre.reason);
          await notifyFailure(post, pre.reason);
          return "FAILED";
        case "defer":
          await release(postId, workerId, { status: "SCHEDULED", nextAttemptAt: pre.until });
          await log(postId, "info", "deferred", `${pre.reason}; next check ${pre.until.toISOString()}`);
          return "SCHEDULED";
      }
      if (post.status === "SCHEDULED") {
        await prisma.post.update({
          where: { id: postId },
          data: { status: "PROCESSING", attempts: { increment: 1 }, lastAttemptAt: new Date() },
        });
        post.attempts += 1;
      }
    }

    const { token, account } = await getFreshAccessToken(post.socialAccountId);
    const ctx = buildContext(post, token, account);
    const adapter = getAdapter(post.platform);

    let outcome: PublishOutcome;
    if (statusPhase) {
      const since = Date.parse(String(ctx.state.publishingStartedAt ?? post.lastAttemptAt?.toISOString() ?? new Date().toISOString()));
      if (Date.now() - since > MAX_CONFIRM_WAIT_MS)
        throw new PublishError("UNKNOWN_OUTCOME", `${adapter.label} did not confirm publication within ${MAX_CONFIRM_WAIT_MS / 3600_000} hours. Check the account before retrying.`, "confirm_timeout");
      outcome = await adapter.checkStatus(ctx, post.remoteId);
    } else {
      await prisma.post.update({ where: { id: postId }, data: { status: "PUBLISHING" } });
      if (!ctx.state.publishingStartedAt) await ctx.saveState({ publishingStartedAt: new Date().toISOString() });
      await log(postId, "info", "publishing", `Publishing to ${adapter.label} (attempt ${post.attempts})`);
      outcome = await adapter.publish(ctx);
    }

    if (outcome.status === "processing") {
      await ctx.saveState({ awaitingConfirmation: true, statusErrors: 0 });
      await release(postId, workerId, {
        status: "PUBLISHING",
        remoteId: outcome.remoteId ?? post.remoteId,
        nextAttemptAt: new Date(Date.now() + Math.max(5, outcome.checkAfterSec) * 1000),
      });
      return "PUBLISHING";
    }

    await ctx.saveState({ awaitingConfirmation: null });
    await release(postId, workerId, {
      status: "PUBLISHED",
      remoteId: outcome.remoteId,
      remoteUrl: outcome.url ?? null,
      publishedAt: new Date(),
      lastError: null,
      lastErrorCode: null,
      errorKind: null,
      nextAttemptAt: null,
    });
    await prisma.socialAccount.update({ where: { id: post.socialAccountId }, data: { consecutiveFailures: 0, lastCheckedAt: new Date() } });
    await log(postId, "info", "published", `Published on ${adapter.label}${outcome.url ? `: ${outcome.url}` : ""}`, { remoteId: outcome.remoteId });
    await notify(post.userId, {
      type: "post_published",
      title: `Published to ${adapter.label}`,
      body: `"${post.title || post.caption.slice(0, 80) || "Your video"}" is live on ${account.displayName}.`,
      link: outcome.url ?? `/analytics`,
      dedupeKey: `published:${postId}`,
    });
    return "PUBLISHED";
  } catch (err) {
    return handleError(post, toPublishError(err), workerId, statusPhase);
  } finally {
    clearInterval(heartbeat);
  }
}

async function handleError(post: FullPost, err: PublishError, workerId: string, statusPhase: boolean): Promise<PostStatus> {
  const base = { lastError: err.message.slice(0, 2000), lastErrorCode: err.code ?? null, errorKind: err.kind };
  await log(post.id, err.kind === "TRANSIENT" || err.kind === "RATE_LIMIT" ? "warn" : "error", `error_${err.kind.toLowerCase()}`, err.message, { code: err.code ?? null });

  if (err.kind === "AUTH") {
    await release(post.id, workerId, { ...base, status: "PAUSED", pausedFromStatus: statusPhase ? "PUBLISHING" : "SCHEDULED" });
    await markNeedsReauth(post.socialAccount, err.message);
    return "PAUSED";
  }

  if (err.kind === "TRANSIENT" || err.kind === "RATE_LIMIT") {
    const delay = err.retryAfterSec ? err.retryAfterSec * 1000 : backoffMs(Math.max(1, post.attempts));
    if (statusPhase) {
      const fresh = await prisma.post.findUnique({ where: { id: post.id }, select: { remoteState: true } });
      const st = { ...((fresh?.remoteState as Record<string, unknown>) ?? {}) };
      const n = Number(st.statusErrors ?? 0) + 1;
      if (n < MAX_STATUS_ERRORS) {
        st.statusErrors = n;
        await release(post.id, workerId, { ...base, remoteState: st as Prisma.InputJsonValue, nextAttemptAt: new Date(Date.now() + delay) });
        return "PUBLISHING";
      }
    } else if (post.attempts < post.maxAttempts) {
      await release(post.id, workerId, { ...base, status: "SCHEDULED", nextAttemptAt: new Date(Date.now() + delay) });
      await log(post.id, "info", "retry_scheduled", `Retry ${post.attempts + 1}/${post.maxAttempts} in ${Math.round(delay / 60_000)} min`);
      return "SCHEDULED";
    }
    base.lastError = `${base.lastError} (gave up after ${post.attempts} attempts)`;
  }

  // PERMANENT, UNKNOWN_OUTCOME, or retries exhausted.
  await release(post.id, workerId, { ...base, status: "FAILED", nextAttemptAt: null });
  await notifyFailure(post, err.kind === "UNKNOWN_OUTCOME" ? `${err.message}` : err.message);

  const acc = await prisma.socialAccount.update({
    where: { id: post.socialAccountId },
    data: { consecutiveFailures: { increment: 1 } },
  });
  if (acc.consecutiveFailures >= ACCOUNT_FAILURE_PAUSE_THRESHOLD && acc.status === "ACTIVE") {
    const reason = `${acc.consecutiveFailures} consecutive publishing failures. Last error: ${err.message}`.slice(0, 500);
    await prisma.socialAccount.update({ where: { id: acc.id }, data: { status: "PAUSED", statusReason: reason } });
    const paused = await pauseAccountPosts(acc.id, "Account paused by the safety monitor after repeated failures");
    await notify(post.userId, {
      type: "safety_warning",
      title: `Publishing paused for ${acc.displayName}`,
      body: `${reason}\n\nTo protect the account, ${paused} upcoming post(s) were paused. Review the errors, then resume the account in Connected Accounts.`,
      link: "/accounts",
      dedupeKey: `acct-paused:${acc.id}:${new Date().toISOString().slice(0, 13)}`,
    });
  }
  return "FAILED";
}

async function notifyFailure(post: FullPost, reason: string) {
  await notify(post.userId, {
    type: "post_failed",
    title: `Publishing to ${post.platform.charAt(0) + post.platform.slice(1).toLowerCase()} failed`,
    body: `"${post.title || post.caption.slice(0, 60) || "Untitled"}": ${reason}`,
    link: `/queue?status=FAILED`,
    dedupeKey: `failed:${post.id}:${post.attempts}`,
  });
}

/** One full pass: claim due posts and process them with bounded concurrency. */
export async function runPublishPass(workerId: string, concurrency: number): Promise<number> {
  let total = 0;
  for (;;) {
    const ids = await claimDuePosts(workerId, concurrency);
    if (!ids.length) return total;
    await Promise.all(ids.map((id) => processPost(id, workerId)));
    total += ids.length;
    if (total > 200) return total; // yield; the next tick continues
  }
}
