import { Prisma, type Platform, type Post, type PostStatus, type SocialAccount, type User, type Video } from "@prisma/client";
import { DateTime } from "luxon";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { prisma } from "../db";
import { badRequest, conflict, notFound } from "../errors";
import { localToUtc } from "../time";
import { validateVideoForPlatform } from "../video/specs";
import { lintContent, normalizeHashtag, similarity } from "../safety/content";
import { evaluateSlots, type LimitPolicy, type Slot } from "../safety/limits";
import { policyFor } from "./accounts";
import { audit } from "../audit";

// ---------- input schemas ----------

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Time must be HH:mm");
const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be YYYY-MM-DD");

export const contentSchema = z.object({
  title: z.string().max(300).default(""),
  caption: z.string().max(10000).default(""),
  description: z.string().max(10000).default(""),
  hashtags: z.array(z.string().max(101)).max(40).default([]),
});

export const optionsSchema = z
  .object({
    // YouTube
    privacy: z.enum(["public", "unlisted", "private"]).optional(),
    madeForKids: z.boolean().optional(),
    containsSyntheticMedia: z.boolean().optional(),
    categoryId: z.string().regex(/^\d{1,3}$/).optional(),
    notifySubscribers: z.boolean().optional(),
    uploadThumbnail: z.boolean().optional(),
    tags: z.array(z.string().max(100)).max(30).optional(),
    // TikTok
    privacyLevel: z.enum(["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "FOLLOWER_OF_CREATOR", "SELF_ONLY"]).optional(),
    disableComment: z.boolean().optional(),
    disableDuet: z.boolean().optional(),
    disableStitch: z.boolean().optional(),
    brandedContent: z.boolean().optional(),
    yourBrand: z.boolean().optional(),
    aiGeneratedContent: z.boolean().optional(),
    musicConsent: z.boolean().optional(),
    // Instagram
    shareToFeed: z.boolean().optional(),
  })
  .strict()
  .default({});

export const targetSchema = contentSchema.extend({
  accountId: z.string().max(40),
  date: ymd,
  time: hhmm,
  options: optionsSchema,
});

export const createPostsSchema = z.object({
  videoId: z.string().max(40),
  targets: z.array(targetSchema).min(1).max(10),
  aiGenerated: z.boolean().default(false),
  mode: z.enum(["draft", "submit", "approve"]).default("submit"),
  dryRun: z.boolean().default(false),
});

export const updatePostSchema = contentSchema.partial().extend({
  date: ymd.optional(),
  time: hhmm.optional(),
  options: optionsSchema.optional(),
});

export const bulkScheduleSchema = z.object({
  videoIds: z.array(z.string().max(40)).min(1).max(100),
  accounts: z.array(z.object({ accountId: z.string().max(40), time: hhmm, options: optionsSchema })).min(1).max(10),
  startDate: ymd,
  everyNDays: z.number().int().min(1).max(30).default(1),
  skipWeekdays: z.array(z.number().int().min(1).max(7)).max(6).default([]), // ISO weekday numbers
  mode: z.enum(["draft", "submit", "approve"]).default("submit"),
  dryRun: z.boolean().default(true),
});

// ---------- helpers ----------

export interface Verdict {
  key: string;
  accountId: string;
  platform: Platform;
  scheduledAt: string;
  errors: string[];
  warnings: string[];
}

type Draft = z.infer<typeof contentSchema> & { key: string; postId?: string; accountId: string; videoId: string; at: Date; options: Record<string, unknown> };

export function cleanHashtags(tags: string[]): string[] {
  const out: string[] = [];
  for (const t of tags) {
    const n = normalizeHashtag(t);
    if (n && !out.some((o) => o.toLowerCase() === n.toLowerCase())) out.push(n);
  }
  return out;
}

export function validateOptions(platform: Platform, o: Record<string, unknown>): string[] {
  const errors: string[] = [];
  if (platform === "YOUTUBE") {
    if (typeof o.madeForKids !== "boolean") errors.push("YouTube: choose whether the video is made for kids (required by law/COPPA)");
    if (!o.privacy) errors.push("YouTube: choose a visibility (public, unlisted or private)");
  }
  if (platform === "TIKTOK") {
    if (!o.privacyLevel) errors.push("TikTok: choose who can view this video (TikTok requires an explicit choice)");
    if (o.musicConsent !== true) errors.push("TikTok: you must agree to TikTok's Music Usage Confirmation");
    if (o.brandedContent && o.privacyLevel === "SELF_ONLY") errors.push("TikTok: branded content can't be private");
  }
  return errors;
}

async function loadContext(userId: string, accountIds: string[]) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  const accounts = await prisma.socialAccount.findMany({ where: { userId, id: { in: [...new Set(accountIds)] } } });
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const policies = new Map<string, LimitPolicy>(accounts.map((a) => [a.id, policyFor(a, user)]));
  return { user, byId, policies };
}

/** Full evaluation of prospective posts: specs, content, options, duplicates, frequency limits. */
export async function evaluateDrafts(userId: string, drafts: Draft[], opts: { forApproval?: boolean } = {}): Promise<Verdict[]> {
  const { user, byId, policies } = await loadContext(userId, drafts.map((d) => d.accountId));
  const videoIds = [...new Set(drafts.map((d) => d.videoId))];
  const videos = new Map((await prisma.video.findMany({ where: { userId, id: { in: videoIds }, deletedAt: null } })).map((v) => [v.id, v]));
  const accountIds = [...byId.keys()];

  const horizonStart = new Date(Math.min(...drafts.map((d) => d.at.getTime())) - 8 * 24 * 3600_000);
  const horizonEnd = new Date(Math.max(...drafts.map((d) => d.at.getTime())) + 8 * 24 * 3600_000);
  const existing = await prisma.post.findMany({
    where: {
      userId,
      socialAccountId: { in: accountIds },
      status: { in: ["SCHEDULED", "AWAITING_APPROVAL", "PROCESSING", "PUBLISHING", "PUBLISHED", "PAUSED"] },
      OR: [{ scheduledAt: { gte: horizonStart, lte: horizonEnd } }, { publishedAt: { gte: horizonStart, lte: horizonEnd } }],
    },
    select: { id: true, socialAccountId: true, videoId: true, scheduledAt: true, publishedAt: true, status: true },
  });
  const existingSlots: Slot[] = existing.map((e) => ({ id: e.id, accountId: e.socialAccountId, videoId: e.videoId, at: e.publishedAt ?? e.scheduledAt }));
  const candidates: Slot[] = drafts.map((d) => ({ id: d.postId ?? d.key, accountId: d.accountId, videoId: d.videoId, at: d.at }));
  const slotVerdicts = evaluateSlots(candidates, existingSlots, policies, user.timezone);

  const out: Verdict[] = [];
  for (const d of drafts) {
    const acc = byId.get(d.accountId);
    const v: Verdict = { key: d.key, accountId: d.accountId, platform: acc?.platform ?? "X", scheduledAt: d.at.toISOString(), errors: [], warnings: [] };
    out.push(v);
    if (!acc) {
      v.errors.push("Account not found");
      continue;
    }
    if (acc.status === "DISCONNECTED") v.errors.push("Account is disconnected");
    else if (acc.status !== "ACTIVE") v.warnings.push(`Account is ${acc.status.toLowerCase().replace("_", " ")}; the post will wait until the account is active`);
    const video = videos.get(d.videoId);
    if (!video) {
      v.errors.push("Video not found");
      continue;
    }
    if (video.status !== "READY") v.errors.push(video.status === "FAILED" ? `Video failed processing: ${video.statusReason}` : "Video is still processing; schedule it once it's ready");
    else {
      const spec = validateVideoForPlatform(acc.platform, {
        sizeBytes: Number(video.sizeBytes),
        durationSec: video.durationSec,
        width: video.width,
        height: video.height,
        fps: video.fps,
        ext: path.extname(video.originalFilename).slice(1) || "mp4",
      }, { maxDurationOverride: (acc.meta as { maxDurationSec?: number } | null)?.maxDurationSec });
      v.errors.push(...spec.errors);
      v.warnings.push(...spec.warnings);
    }
    const lint = lintContent(acc.platform, d);
    v.errors.push(...lint.errors, ...validateOptions(acc.platform, d.options));
    v.warnings.push(...lint.warnings);

    // Duplicate protection.
    const live = existing.find((e) => e.id !== d.postId && e.videoId === d.videoId && e.socialAccountId === d.accountId && e.status !== "PUBLISHED");
    if (live) v.errors.push("This video is already scheduled for this account");
    const published = await prisma.post.findFirst({
      where: {
        id: d.postId ? { not: d.postId } : undefined,
        socialAccountId: d.accountId,
        status: "PUBLISHED",
        OR: [{ videoId: d.videoId }, ...(video.sha256 ? [{ video: { sha256: video.sha256 } }] : [])],
      },
      select: { id: true },
    });
    if (published) v.errors.push("This video (or an identical file) was already published to this account. Re-uploading identical content is blocked.");
    const sameBatch = drafts.filter((o) => o !== d && o.videoId === d.videoId && o.accountId === d.accountId);
    if (sameBatch.length) v.errors.push("The same video is scheduled twice for this account in this batch");

    // Repetitive captions on the same account.
    const recent = await prisma.post.findMany({
      where: { socialAccountId: d.accountId, id: d.postId ? { not: d.postId } : undefined, status: { notIn: ["CANCELLED", "DRAFT"] } },
      orderBy: { scheduledAt: "desc" },
      take: 20,
      select: { caption: true, title: true },
    });
    const text = `${d.title} ${d.caption}`;
    if (text.trim().length > 20 && recent.some((r) => similarity(text, `${r.title} ${r.caption}`) > 0.8))
      v.warnings.push("This text is very similar to a recent post on this account; varied captions avoid looking repetitive");

    const slot = slotVerdicts.get(d.postId ?? d.key);
    if (slot) {
      v.errors.push(...slot.errors);
      v.warnings.push(...slot.warnings);
    }
    if (opts.forApproval && user.publishingPaused) v.warnings.push("Publishing is currently paused for your workspace");
  }
  return out;
}

function statusFor(mode: "draft" | "submit" | "approve"): { status: PostStatus; approvedAt: Date | null } {
  if (mode === "draft") return { status: "DRAFT", approvedAt: null };
  if (mode === "approve") return { status: "SCHEDULED", approvedAt: new Date() };
  return { status: "AWAITING_APPROVAL", approvedAt: null };
}

function handleUniqueViolation(err: unknown): never {
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002")
    throw conflict("This video is already scheduled for one of these accounts (duplicate publishing blocked)");
  throw err;
}

// ---------- commands ----------

export async function createPosts(userId: string, input: z.infer<typeof createPostsSchema>) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  const video = await prisma.video.findFirst({ where: { id: input.videoId, userId, deletedAt: null } });
  if (!video) throw notFound("Video not found");
  const drafts: Draft[] = input.targets.map((t, i) => ({
    key: `t${i}`,
    accountId: t.accountId,
    videoId: video.id,
    at: localToUtc(t.date, t.time, user.timezone),
    title: t.title.trim(),
    caption: t.caption.trim(),
    description: t.description.trim(),
    hashtags: cleanHashtags(t.hashtags),
    options: t.options,
  }));
  const verdicts = await evaluateDrafts(userId, drafts, { forApproval: input.mode === "approve" });
  const blocking = input.mode !== "draft" && verdicts.some((v) => v.errors.length);
  if (input.dryRun || blocking) return { created: [] as Post[], verdicts, blocked: blocking };

  const { status, approvedAt } = statusFor(input.mode);
  const groupId = randomUUID();
  const accounts = await prisma.socialAccount.findMany({ where: { userId, id: { in: drafts.map((d) => d.accountId) } } });
  const created = await prisma
    .$transaction(
      drafts.map((d) =>
        prisma.post.create({
          data: {
            userId,
            videoId: video.id,
            socialAccountId: d.accountId,
            platform: accounts.find((a) => a.id === d.accountId)!.platform,
            groupId,
            title: d.title,
            caption: d.caption,
            description: d.description,
            hashtags: d.hashtags,
            options: d.options as Prisma.InputJsonValue,
            aiGenerated: input.aiGenerated,
            scheduledAt: d.at,
            status,
            approvedAt,
          },
        }),
      ),
    )
    .catch(handleUniqueViolation);
  await audit("post.create", { userId, targetType: "video", targetId: video.id, meta: { count: created.length, status } });
  return { created, verdicts, blocked: false };
}

export async function bulkSchedule(userId: string, input: z.infer<typeof bulkScheduleSchema>) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  if (input.mode === "approve" && user.approvalMode !== "BATCH")
    throw badRequest("Approving many posts at once requires Batch approval mode (Settings). In Manual mode each post is approved individually.");
  const videos = await prisma.video.findMany({ where: { userId, id: { in: input.videoIds }, deletedAt: null } });
  const byId = new Map(videos.map((v) => [v.id, v]));
  const ordered = input.videoIds.map((id) => byId.get(id)).filter((v): v is Video => Boolean(v));
  if (ordered.length !== input.videoIds.length) throw notFound("One or more videos were not found");
  const accounts = await prisma.socialAccount.findMany({ where: { userId, id: { in: input.accounts.map((a) => a.accountId) } } });
  if (accounts.length !== new Set(input.accounts.map((a) => a.accountId)).size) throw notFound("One or more accounts were not found");

  // Walk the calendar from startDate, skipping excluded weekdays, one video per slot.
  const drafts: Draft[] = [];
  let day = DateTime.fromISO(input.startDate, { zone: user.timezone });
  for (const video of ordered) {
    let guard = 0;
    while (input.skipWeekdays.includes(day.weekday) && guard++ < 7) day = day.plus({ days: 1 });
    for (const a of input.accounts) {
      const acc = accounts.find((x) => x.id === a.accountId)!;
      const pd = (video.preferredDescription ?? "").trim();
      drafts.push({
        key: `${video.id}:${acc.id}`,
        accountId: acc.id,
        videoId: video.id,
        at: localToUtc(day.toISODate()!, a.time, user.timezone),
        title: (video.preferredTitle ?? video.title).trim(),
        caption: (video.preferredCaption ?? "").trim(),
        description: pd,
        hashtags: cleanHashtags(video.preferredHashtags),
        options: a.options,
      });
    }
    day = day.plus({ days: input.everyNDays });
  }
  const verdicts = await evaluateDrafts(userId, drafts);
  const blocking = input.mode !== "draft" && verdicts.some((v) => v.errors.length);
  const preview = drafts.map((d) => ({ key: d.key, videoId: d.videoId, accountId: d.accountId, scheduledAt: d.at.toISOString(), title: d.title }));
  if (input.dryRun || blocking) return { created: 0, verdicts, preview, blocked: blocking };

  const { status, approvedAt } = statusFor(input.mode);
  const groupId = randomUUID();
  const created = await prisma
    .$transaction(
      drafts.map((d) =>
        prisma.post.create({
          data: {
            userId,
            videoId: d.videoId,
            socialAccountId: d.accountId,
            platform: accounts.find((a) => a.id === d.accountId)!.platform,
            groupId,
            title: d.title,
            caption: d.caption,
            description: d.description,
            hashtags: d.hashtags,
            options: d.options as Prisma.InputJsonValue,
            aiGenerated: false,
            scheduledAt: d.at,
            status,
            approvedAt,
          },
        }),
      ),
    )
    .catch(handleUniqueViolation);
  await audit("post.bulk_schedule", { userId, meta: { count: created.length, status } });
  return { created: created.length, verdicts, preview, blocked: false };
}

export async function getOwnedPost(userId: string, id: string) {
  const post = await prisma.post.findFirst({ where: { id, userId }, include: { video: true, socialAccount: true } });
  if (!post) throw notFound("Post not found");
  return post;
}

/** Conditional update: refuses if a worker holds the post. */
async function guardedUpdate(post: Post, data: Prisma.PostUpdateManyMutationInput, allowed: PostStatus[]) {
  const r = await prisma.post
    .updateMany({
      where: { id: post.id, userId: post.userId, status: { in: allowed }, OR: [{ lockedUntil: null }, { lockedUntil: { lt: new Date() } }] },
      data,
    })
    .catch(handleUniqueViolation);
  if (!r.count) throw conflict("This post changed or is being published right now. Refresh and try again.");
}

const EDITABLE: PostStatus[] = ["DRAFT", "AWAITING_APPROVAL", "SCHEDULED", "PAUSED", "FAILED"];

export async function updatePost(userId: string, id: string, input: z.infer<typeof updatePostSchema>) {
  const post = await getOwnedPost(userId, id);
  if (!EDITABLE.includes(post.status)) throw conflict(`A ${post.status.toLowerCase()} post can't be edited`);
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  const local = DateTime.fromJSDate(post.scheduledAt).setZone(user.timezone);
  const date = input.date ?? local.toISODate()!;
  const time = input.time ?? local.toFormat("HH:mm");
  const at = localToUtc(date, time, user.timezone);
  const next = {
    title: input.title?.trim() ?? post.title,
    caption: input.caption?.trim() ?? post.caption,
    description: input.description?.trim() ?? post.description,
    hashtags: input.hashtags ? cleanHashtags(input.hashtags) : post.hashtags,
    options: input.options ?? ((post.options as Record<string, unknown>) ?? {}),
  };
  const contentChanged =
    next.title !== post.title ||
    next.caption !== post.caption ||
    next.description !== post.description ||
    next.hashtags.join(" ") !== post.hashtags.join(" ") ||
    JSON.stringify(next.options) !== JSON.stringify(post.options ?? {});

  const [verdict] = await evaluateDrafts(userId, [{ key: post.id, postId: post.id, accountId: post.socialAccountId, videoId: post.videoId, at, ...next }]);
  if (post.status !== "DRAFT" && verdict.errors.length) return { post, verdict, blocked: true };

  // Any content change invalidates a previous approval: the user must review what will be published.
  const needsReapproval = contentChanged && post.approvedAt !== null;
  await guardedUpdate(
    post,
    {
      ...next,
      options: next.options as Prisma.InputJsonValue,
      scheduledAt: at,
      nextAttemptAt: null,
      ...(needsReapproval ? { approvedAt: null, status: post.status === "DRAFT" ? "DRAFT" : "AWAITING_APPROVAL" } : {}),
    },
    EDITABLE,
  );
  await audit("post.update", { userId, targetType: "post", targetId: id, meta: { contentChanged, rescheduled: at.getTime() !== post.scheduledAt.getTime() } });
  return { post: await getOwnedPost(userId, id), verdict, blocked: false };
}

export async function approvePosts(userId: string, ids: string[]) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  if (ids.length > 1 && user.approvalMode !== "BATCH") throw badRequest("Batch approval is off. Approve posts one by one, or enable Batch approval mode in Settings.");
  const posts = await prisma.post.findMany({ where: { userId, id: { in: ids } } });
  if (posts.length !== ids.length) throw notFound("Post not found");
  for (const p of posts) if (!["AWAITING_APPROVAL", "DRAFT"].includes(p.status)) throw conflict(`Only drafts and posts awaiting approval can be approved`);
  const verdicts = await evaluateDrafts(
    userId,
    posts.map((p) => ({ key: p.id, postId: p.id, accountId: p.socialAccountId, videoId: p.videoId, at: p.scheduledAt, title: p.title, caption: p.caption, description: p.description, hashtags: p.hashtags, options: (p.options as Record<string, unknown>) ?? {} })),
    { forApproval: true },
  );
  if (verdicts.some((v) => v.errors.length)) return { approved: 0, verdicts, blocked: true };
  for (const p of posts) await guardedUpdate(p, { status: "SCHEDULED", approvedAt: new Date() }, ["AWAITING_APPROVAL", "DRAFT"]);
  await audit("post.approve", { userId, meta: { ids } });
  return { approved: posts.length, verdicts, blocked: false };
}

export async function cancelPost(userId: string, id: string) {
  const post = await getOwnedPost(userId, id);
  if (["PROCESSING", "PUBLISHING"].includes(post.status)) throw conflict("This post is being published and can't be cancelled now");
  if (["PUBLISHED", "CANCELLED"].includes(post.status)) throw conflict(`Post is already ${post.status.toLowerCase()}`);
  await guardedUpdate(post, { status: "CANCELLED", nextAttemptAt: null }, ["DRAFT", "AWAITING_APPROVAL", "SCHEDULED", "PAUSED", "FAILED"]);
  await audit("post.cancel", { userId, targetType: "post", targetId: id });
}

export async function pausePost(userId: string, id: string) {
  const post = await getOwnedPost(userId, id);
  if (!["SCHEDULED", "AWAITING_APPROVAL"].includes(post.status)) throw conflict("Only scheduled posts can be paused");
  await guardedUpdate(post, { status: "PAUSED", pausedFromStatus: post.status }, ["SCHEDULED", "AWAITING_APPROVAL"]);
}

export async function resumePost(userId: string, id: string) {
  const post = await getOwnedPost(userId, id);
  if (post.status !== "PAUSED") throw conflict("Post is not paused");
  if (post.socialAccount.status !== "ACTIVE") throw conflict("Reconnect or resume the account first");
  const target = post.pausedFromStatus ?? "SCHEDULED";
  if (target === "SCHEDULED" && post.scheduledAt.getTime() < Date.now()) throw badRequest("The scheduled time has passed. Pick a new time first.");
  if (target === "SCHEDULED" && !post.approvedAt) {
    await guardedUpdate(post, { status: "AWAITING_APPROVAL", pausedFromStatus: null }, ["PAUSED"]);
    return;
  }
  await guardedUpdate(post, { status: target, pausedFromStatus: null, nextAttemptAt: target === "PUBLISHING" ? new Date() : null, lastError: null }, ["PAUSED"]);
}

export async function retryPost(userId: string, id: string, confirmNotPublished: boolean) {
  const post = await getOwnedPost(userId, id);
  if (post.status !== "FAILED") throw conflict("Only failed posts can be retried");
  if (post.errorKind === "UNKNOWN_OUTCOME" && !confirmNotPublished)
    throw badRequest("This post may already have been published. Check the account, then confirm it was not published to retry.", { needsConfirmation: true });
  if (post.socialAccount.status !== "ACTIVE") throw conflict("Reconnect or resume the account first");
  const state = (post.remoteState as Record<string, unknown>) ?? {};
  const resumeConfirmation = state.awaitingConfirmation && post.errorKind !== "UNKNOWN_OUTCOME";
  const when = post.scheduledAt.getTime() > Date.now() ? post.scheduledAt : new Date();
  await guardedUpdate(
    post,
    resumeConfirmation
      ? { status: "PUBLISHING", nextAttemptAt: new Date(), lastError: null, errorKind: null }
      : { status: post.approvedAt ? "SCHEDULED" : "AWAITING_APPROVAL", scheduledAt: when, nextAttemptAt: null, attempts: 0, remoteState: Prisma.DbNull, remoteId: null, lastError: null, errorKind: null, lastErrorCode: null },
    ["FAILED"],
  );
  await prisma.publishLog.create({ data: { postId: id, level: "info", event: "manual_retry", message: confirmNotPublished ? "Manual retry (user confirmed the post was not published)" : "Manual retry" } });
  await audit("post.retry", { userId, targetType: "post", targetId: id, meta: { confirmNotPublished } });
}

export async function setWorkspacePaused(userId: string, paused: boolean) {
  await prisma.user.update({ where: { id: userId }, data: { publishingPaused: paused } });
  if (paused) {
    const r = await prisma.post.updateMany({ where: { userId, status: "SCHEDULED", lockedBy: null }, data: { status: "PAUSED", pausedFromStatus: "SCHEDULED" } });
    await audit("publishing.pause", { userId, meta: { posts: r.count } });
    return { affected: r.count, overdue: 0 };
  }
  const r = await prisma.post.updateMany({
    where: { userId, status: "PAUSED", pausedFromStatus: "SCHEDULED", scheduledAt: { gt: new Date() }, socialAccount: { status: "ACTIVE" } },
    data: { status: "SCHEDULED", pausedFromStatus: null },
  });
  const overdue = await prisma.post.count({ where: { userId, status: "PAUSED", scheduledAt: { lte: new Date() } } });
  await audit("publishing.resume", { userId, meta: { posts: r.count, overdue } });
  return { affected: r.count, overdue };
}

export type PostWithRelations = Post & { video: Pick<Video, "id" | "title" | "thumbnailKey" | "durationSec">; socialAccount: Pick<SocialAccount, "id" | "displayName" | "platform" | "username" | "status"> };
export type { User };
