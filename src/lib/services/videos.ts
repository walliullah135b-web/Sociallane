import { Prisma, type Video } from "@prisma/client";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { z } from "zod";
import { prisma } from "../db";
import { env } from "../env";
import { badRequest, conflict, notFound } from "../errors";
import { storage, thumbnailKey, videoKey } from "../storage";
import { enqueueJob } from "../jobs";
import { ALLOWED_UPLOAD_EXTENSIONS, ALLOWED_UPLOAD_MIME } from "../video/specs";
import { extractFrame, probe, sha256File } from "../video/ffmpeg";
import { aiProvider, normalizeOutput } from "../ai";
import { notify } from "../notifications";
import { assertDiskSpaceFor } from "../storage/disk";

/**
 * Path of the video on local disk for ffmpeg. With local storage the stored file is
 * used directly (no copy: disk space on a free VM is precious); otherwise it is
 * downloaded into the job's temporary directory.
 */
async function workingCopy(key: string, dir: string, ext: string) {
  const s = storage();
  if (s.localPath) return s.localPath(key);
  const file = path.join(dir, `video${ext || ".mp4"}`);
  await s.downloadToFile(key, file);
  return file;
}

export const initUploadSchema = z.object({
  filename: z.string().min(1).max(255),
  size: z.number().int().positive(),
  contentType: z.string().max(100),
  folderId: z.string().max(40).nullish(),
  replaceVideoId: z.string().max(40).optional(),
});

function quotaBytes() {
  return Number(process.env.USER_STORAGE_QUOTA_MB ?? 10240) * 1024 * 1024;
}

export async function getOwnedVideo(userId: string, id: string, opts: { includeDeleted?: boolean } = {}): Promise<Video> {
  // Always filter by userId: a video id from another user behaves exactly like a missing one.
  const v = await prisma.video.findFirst({ where: { id, userId, ...(opts.includeDeleted ? {} : { deletedAt: null }) } });
  if (!v) throw notFound("Video not found");
  return v;
}

export async function initUpload(userId: string, input: z.infer<typeof initUploadSchema>, appUrl: string) {
  const ext = path.extname(input.filename).slice(1).toLowerCase();
  if (!(ALLOWED_UPLOAD_EXTENSIONS as readonly string[]).includes(ext)) throw badRequest(`Unsupported file type .${ext}. Use MP4, MOV, M4V or WebM.`);
  const mime = input.contentType.toLowerCase();
  if (!(ALLOWED_UPLOAD_MIME as readonly string[]).includes(mime)) throw badRequest(`Unsupported content type ${input.contentType}`);
  if (input.size > env().MAX_UPLOAD_MB * 1024 * 1024) throw badRequest(`File is larger than the ${env().MAX_UPLOAD_MB} MB upload limit`);

  await assertDiskSpaceFor(input.size);
  const used = await prisma.video.aggregate({ where: { userId, deletedAt: null }, _sum: { sizeBytes: true } });
  if (Number(used._sum.sizeBytes ?? 0) + input.size > quotaBytes())
    throw badRequest(`Storage quota exceeded (${Math.round(quotaBytes() / 1024 ** 3)} GB). Delete unused videos first.`);

  if (input.folderId) {
    const f = await prisma.folder.findFirst({ where: { id: input.folderId, userId } });
    if (!f) throw notFound("Folder not found");
  }

  let video: Video;
  if (input.replaceVideoId) {
    video = await getOwnedVideo(userId, input.replaceVideoId);
    const busy = await prisma.post.count({ where: { videoId: video.id, status: { in: ["PROCESSING", "PUBLISHING"] } } });
    if (busy) throw conflict("This video is being published right now. Try replacing it later.");
  } else {
    video = await prisma.video.create({
      data: {
        userId,
        title: path.basename(input.filename, path.extname(input.filename)).slice(0, 200) || "Untitled video",
        originalFilename: input.filename.slice(0, 255),
        storageKey: "",
        mimeType: mime,
        sizeBytes: BigInt(input.size),
        folderId: input.folderId ?? null,
        status: "UPLOADING",
      },
    });
  }

  const key = videoKey(userId, video.id, ext);
  const plan = await storage().initUpload(key, input.size, mime, `${appUrl}/api/videos/${video.id}/upload`);
  const data: Prisma.VideoUpdateInput = input.replaceVideoId
    ? { pendingStorageKey: key, uploadId: plan.mode === "multipart" ? plan.uploadId : null }
    : { storageKey: key, uploadId: plan.mode === "multipart" ? plan.uploadId : null };
  // While replacing, the new file's metadata is parked in statusReason until the upload completes.
  if (input.replaceVideoId) data.statusReason = JSON.stringify({ replacing: { filename: input.filename, size: input.size, mime } });
  await prisma.video.update({ where: { id: video.id }, data });
  return { videoId: video.id, plan };
}

export const completeUploadSchema = z.object({
  parts: z.array(z.object({ partNumber: z.number().int().min(1).max(10000), etag: z.string().max(200) })).max(10000).optional(),
});

export async function completeUpload(userId: string, videoId: string, input: z.infer<typeof completeUploadSchema>) {
  const video = await getOwnedVideo(userId, videoId);
  const replacing = Boolean(video.pendingStorageKey);
  const key = video.pendingStorageKey ?? video.storageKey;
  if (!replacing && video.status !== "UPLOADING") throw conflict("Upload already completed");

  await storage().completeUpload(key, video.uploadId ?? undefined, input.parts);
  const head = await storage().head(key);
  if (!head) throw badRequest("The uploaded file was not found in storage. Please upload again.");

  let expected = Number(video.sizeBytes);
  let filename = video.originalFilename;
  let mime = video.mimeType;
  if (replacing) {
    const meta = JSON.parse(video.statusReason ?? "{}").replacing ?? {};
    expected = meta.size;
    filename = meta.filename ?? filename;
    mime = meta.mime ?? mime;
  }
  if (head.size !== expected) {
    await storage().delete(key).catch(() => {});
    throw badRequest(`Upload incomplete: received ${head.size} of ${expected} bytes`);
  }

  if (replacing) {
    const oldKey = video.storageKey;
    await prisma.$transaction(async (tx) => {
      await tx.video.update({
        where: { id: video.id },
        data: {
          storageKey: key,
          pendingStorageKey: null,
          uploadId: null,
          originalFilename: filename,
          mimeType: mime,
          sizeBytes: BigInt(head.size),
          status: "PROCESSING",
          statusReason: null,
          durationSec: null,
          width: null,
          height: null,
          fps: null,
          sha256: null,
        },
      });
      // Content changed: anything not yet published must be approved again.
      const affected = await tx.post.updateMany({
        where: { videoId: video.id, status: { in: ["SCHEDULED", "PAUSED", "AWAITING_APPROVAL"] } },
        data: { status: "AWAITING_APPROVAL", approvedAt: null, remoteState: Prisma.DbNull },
      });
      if (affected.count) await tx.auditLog.create({ data: { userId, action: "video.replaced", targetType: "video", targetId: video.id, meta: { postsNeedingApproval: affected.count } } });
    });
    if (oldKey && oldKey !== key) await storage().delete(oldKey).catch(() => {});
  } else {
    await prisma.video.update({ where: { id: video.id }, data: { status: "PROCESSING", uploadId: null } });
  }
  await enqueueJob("video.probe", { videoId: video.id }, { dedupeKey: `probe:${video.id}` });
  return prisma.video.findUniqueOrThrow({ where: { id: video.id } });
}

/** Soft delete: remove the file, keep the record so publishing history remains intact. */
export async function deleteVideo(userId: string, videoId: string) {
  const video = await getOwnedVideo(userId, videoId);
  const busy = await prisma.post.count({ where: { videoId, status: { in: ["PROCESSING", "PUBLISHING"] } } });
  if (busy) throw conflict("This video is being published right now and can't be deleted yet.");
  await prisma.post.updateMany({
    where: { videoId, status: { in: ["DRAFT", "AWAITING_APPROVAL", "SCHEDULED", "PAUSED"] } },
    data: { status: "CANCELLED", lastError: "Video was deleted" },
  });
  const hasHistory = await prisma.post.count({ where: { videoId, status: { in: ["PUBLISHED", "FAILED"] } } });
  if (video.uploadId || video.status === "UPLOADING") await storage().abortUpload(video.storageKey, video.uploadId ?? undefined);
  else if (video.storageKey) await storage().delete(video.storageKey).catch(() => {});
  if (video.pendingStorageKey) await storage().delete(video.pendingStorageKey).catch(() => {});
  if (hasHistory) {
    await prisma.video.update({ where: { id: videoId }, data: { deletedAt: new Date(), pendingStorageKey: null, uploadId: null } });
  } else {
    if (video.thumbnailKey) await storage().delete(video.thumbnailKey).catch(() => {});
    await prisma.video.delete({ where: { id: videoId } });
  }
}

/** Worker job: probe metadata, verify it's a real video, hash it, make a thumbnail. */
export async function probeVideoJob(videoId: string) {
  const video = await prisma.video.findUnique({ where: { id: videoId } });
  if (!video || video.deletedAt || video.status !== "PROCESSING") return;
  const dir = await mkdtemp(path.join(tmpdir(), "sl-probe-"));
  try {
    const file = await workingCopy(video.storageKey, dir, path.extname(video.originalFilename));
    let meta;
    try {
      meta = await probe(file);
    } catch (err) {
      await prisma.video.update({ where: { id: videoId }, data: { status: "FAILED", statusReason: `Not a valid video: ${(err as Error).message}`.slice(0, 500) } });
      await storage().delete(video.storageKey).catch(() => {});
      return;
    }
    if (!/mov|mp4|m4a|3gp|matroska|webm/.test(meta.formatName)) {
      await prisma.video.update({ where: { id: videoId }, data: { status: "FAILED", statusReason: `Unsupported container (${meta.formatName})` } });
      await storage().delete(video.storageKey).catch(() => {});
      return;
    }
    const hash = await sha256File(file);
    const thumbPath = path.join(dir, "thumb.jpg");
    await extractFrame(file, Math.min(1, meta.durationSec / 2), thumbPath, 640);
    const tKey = thumbnailKey(video.userId, video.id);
    await storage().put(tKey, await readFile(thumbPath), "image/jpeg");
    if (video.thumbnailKey) await storage().delete(video.thumbnailKey).catch(() => {});

    const ai = aiProvider();
    await prisma.video.update({
      where: { id: videoId },
      data: {
        status: "READY",
        statusReason: null,
        durationSec: meta.durationSec,
        width: meta.width,
        height: meta.height,
        fps: meta.fps,
        videoCodec: meta.videoCodec,
        audioCodec: meta.audioCodec,
        sha256: hash,
        thumbnailKey: tKey,
        aiStatus: ai ? "QUEUED" : video.aiStatus,
      },
    });
    if (ai) await enqueueJob("video.analyze", { videoId }, { dedupeKey: `analyze:${videoId}` });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export const AI_DAILY_LIMIT = () => Number(process.env.AI_DAILY_LIMIT_PER_USER ?? 50);

export async function requestAnalysis(userId: string, videoId: string, notes?: string) {
  const video = await getOwnedVideo(userId, videoId);
  if (!aiProvider()) throw badRequest("AI suggestions are switched off on this server. You can still write titles and captions yourself (the administrator can enable a free local AI model: see docs/FREE_ARCHITECTURE.md).");
  if (video.status !== "READY") throw conflict("The video is still processing");
  const today = new Date(Date.now() - 24 * 3600_000);
  const used = await prisma.aiSuggestion.count({ where: { userId, createdAt: { gt: today } } });
  if (used >= AI_DAILY_LIMIT()) throw badRequest(`Daily AI limit reached (${AI_DAILY_LIMIT()} analyses per 24 hours)`);
  await prisma.video.update({ where: { id: videoId }, data: { aiStatus: "QUEUED", aiError: null } });
  await enqueueJob("video.analyze", { videoId, notes: notes?.slice(0, 1000) ?? null }, { dedupeKey: `analyze:${videoId}` });
}

/** Worker job: run the AI provider on the actual video content. */
export async function analyzeVideoJob(videoId: string, notes?: string | null) {
  const provider = aiProvider();
  const video = await prisma.video.findUnique({ where: { id: videoId } });
  if (!provider || !video || video.deletedAt || video.status !== "READY") return;
  await prisma.video.update({ where: { id: videoId }, data: { aiStatus: "RUNNING", aiError: null } });
  const dir = await mkdtemp(path.join(tmpdir(), "sl-ai-"));
  try {
    const file = await workingCopy(video.storageKey, dir, path.extname(video.originalFilename));
    const dur = video.durationSec ?? 1;
    const n = Math.min(env().AI_FRAME_COUNT, provider.maxFrames ?? 16);
    const framePaths = [];
    for (let i = 0; i < n; i++) {
      const atSec = Math.min(dur - 0.05, (dur * (i + 0.5)) / n);
      const p = path.join(dir, `f${i}.jpg`);
      await extractFrame(file, Math.max(0, atSec), p, provider.frameWidth ?? 768);
      framePaths.push({ path: p, atSec });
    }
    const previous = await prisma.aiSuggestion.findMany({ where: { videoId }, orderBy: { createdAt: "desc" }, take: 3, select: { titles: true } });
    const out = normalizeOutput(
      await provider.analyze({
        filePath: file,
        framePaths,
        mimeType: video.mimeType,
        filename: video.originalFilename,
        durationSec: dur,
        width: video.width ?? 0,
        height: video.height ?? 0,
        userNotes: notes ?? undefined,
        avoid: previous.flatMap((p) => p.titles),
      }),
    );
    await prisma.aiSuggestion.create({
      data: {
        videoId,
        userId: video.userId,
        provider: provider.name,
        model: provider.model,
        summary: out.summary,
        titles: out.titles,
        captions: out.captions,
        hashtags: out.hashtags,
        description: out.description,
        platformDescriptions: (out.platform ?? {}) as Prisma.InputJsonValue,
      },
    });
    await prisma.video.update({ where: { id: videoId }, data: { aiStatus: "DONE" } });
    await notify(video.userId, {
      type: "ai_ready",
      title: "AI suggestions ready",
      body: `Titles and captions for "${video.title}" are ready to review.`,
      link: `/library/${videoId}`,
    });
  } catch (err) {
    await prisma.video.update({ where: { id: videoId }, data: { aiStatus: "FAILED", aiError: (err as Error).message.slice(0, 500) } });
    throw err;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
