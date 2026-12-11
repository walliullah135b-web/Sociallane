import type { Platform } from "@prisma/client";

/**
 * Per-platform video and text constraints. Sources: each platform's official
 * developer documentation (see docs/PLATFORMS.md). Platforms change these
 * values; keep them in one place so they are easy to update.
 */
export interface PlatformSpec {
  label: string;
  containers: string[]; // allowed file extensions
  maxBytes: number;
  minDurationSec: number;
  maxDurationSec: number;
  minAspect?: number; // width / height
  maxAspect?: number;
  recommendedAspect?: { ratio: number; label: string };
  maxWidth?: number;
  maxHeight?: number;
  minSide?: number;
  maxFps?: number;
  minFps?: number;
  titleMax?: number;
  captionMax: number;
  descriptionMax?: number;
  maxHashtags: number;
  needsTitle: boolean;
}

const GB = 1024 ** 3;
const MB = 1024 ** 2;

export const PLATFORM_SPECS: Record<Platform, PlatformSpec> = {
  YOUTUBE: {
    label: "YouTube",
    containers: ["mp4", "mov", "webm", "avi", "mkv", "m4v"],
    maxBytes: 256 * GB,
    minDurationSec: 1,
    maxDurationSec: 12 * 3600, // channels that are not phone-verified are limited to 15 minutes
    titleMax: 100,
    captionMax: 5000,
    descriptionMax: 5000,
    maxHashtags: 15, // YouTube ignores all hashtags on a video with more than 15
    needsTitle: true,
  },
  FACEBOOK: {
    label: "Facebook",
    containers: ["mp4", "mov", "m4v"],
    maxBytes: 10 * GB,
    minDurationSec: 1,
    maxDurationSec: 240 * 60,
    titleMax: 255,
    captionMax: 63206,
    maxHashtags: 30,
    needsTitle: false,
  },
  INSTAGRAM: {
    label: "Instagram",
    containers: ["mp4", "mov"],
    maxBytes: 300 * MB,
    minDurationSec: 3,
    maxDurationSec: 15 * 60,
    minAspect: 0.01,
    maxAspect: 10,
    recommendedAspect: { ratio: 9 / 16, label: "9:16" },
    maxWidth: 1920,
    minFps: 23,
    maxFps: 60,
    captionMax: 2200,
    maxHashtags: 30,
    needsTitle: false,
  },
  TIKTOK: {
    label: "TikTok",
    containers: ["mp4", "mov", "webm"],
    maxBytes: 4 * GB,
    minDurationSec: 3,
    maxDurationSec: 10 * 60, // the real limit is per creator: creator_info.max_video_post_duration_sec
    recommendedAspect: { ratio: 9 / 16, label: "9:16" },
    minSide: 360,
    maxWidth: 4096,
    maxHeight: 4096,
    minFps: 23,
    maxFps: 60,
    captionMax: 2200,
    maxHashtags: 30,
    needsTitle: false,
  },
  X: {
    label: "X",
    containers: ["mp4", "mov"],
    maxBytes: 512 * MB,
    minDurationSec: 0.5,
    maxDurationSec: 140, // longer for Premium accounts
    minAspect: 1 / 3,
    maxAspect: 3,
    maxWidth: 1920,
    maxHeight: 1200,
    minSide: 32,
    maxFps: 60,
    captionMax: 280,
    maxHashtags: 5,
    needsTitle: false,
  },
};

export const ALLOWED_UPLOAD_EXTENSIONS = ["mp4", "mov", "m4v", "webm"] as const;
export const ALLOWED_UPLOAD_MIME = ["video/mp4", "video/quicktime", "video/x-m4v", "video/webm"] as const;

export interface VideoMeta {
  sizeBytes: number;
  durationSec?: number | null;
  width?: number | null;
  height?: number | null;
  fps?: number | null;
  ext: string;
}

export interface ValidationResult {
  errors: string[];
  warnings: string[];
}

export function validateVideoForPlatform(platform: Platform, v: VideoMeta, opts: { maxDurationOverride?: number } = {}): ValidationResult {
  const s = PLATFORM_SPECS[platform];
  const errors: string[] = [];
  const warnings: string[] = [];
  const ext = v.ext.toLowerCase();

  if (!s.containers.includes(ext)) errors.push(`${s.label} does not accept .${ext} files (allowed: ${s.containers.join(", ")})`);
  if (v.sizeBytes > s.maxBytes) errors.push(`File is ${fmtBytes(v.sizeBytes)}; ${s.label} allows up to ${fmtBytes(s.maxBytes)}`);

  if (v.durationSec == null) {
    errors.push("Video has not been analysed yet (duration unknown)");
  } else {
    const maxDur = opts.maxDurationOverride ?? s.maxDurationSec;
    if (v.durationSec < s.minDurationSec) errors.push(`Video is ${v.durationSec.toFixed(1)}s; ${s.label} needs at least ${s.minDurationSec}s`);
    if (v.durationSec > maxDur) errors.push(`Video is ${fmtDur(v.durationSec)}; ${s.label} allows up to ${fmtDur(maxDur)} for this account`);
    if (platform === "YOUTUBE" && v.durationSec > 15 * 60)
      warnings.push("Videos over 15 minutes require a phone-verified YouTube channel");
  }

  if (v.width && v.height) {
    const aspect = v.width / v.height;
    if (s.minAspect && aspect < s.minAspect - 1e-6) errors.push(`Aspect ratio ${aspectLabel(v.width, v.height)} is too tall for ${s.label}`);
    if (s.maxAspect && aspect > s.maxAspect + 1e-6) errors.push(`Aspect ratio ${aspectLabel(v.width, v.height)} is too wide for ${s.label}`);
    if (s.maxWidth && v.width > s.maxWidth) errors.push(`Width ${v.width}px exceeds ${s.label}'s ${s.maxWidth}px limit`);
    if (s.maxHeight && v.height > s.maxHeight) errors.push(`Height ${v.height}px exceeds ${s.label}'s ${s.maxHeight}px limit`);
    if (s.minSide && Math.min(v.width, v.height) < s.minSide) errors.push(`Resolution ${v.width}x${v.height} is below ${s.label}'s minimum`);
    if (s.recommendedAspect && Math.abs(aspect - s.recommendedAspect.ratio) > 0.05)
      warnings.push(`${s.label} recommends ${s.recommendedAspect.label} vertical video; yours is ${aspectLabel(v.width, v.height)} and may be shown with bars or cropped`);
  }
  if (v.fps) {
    if (s.maxFps && v.fps > s.maxFps + 0.5) errors.push(`Frame rate ${v.fps.toFixed(0)}fps exceeds ${s.label}'s ${s.maxFps}fps limit`);
    if (s.minFps && v.fps < s.minFps - 0.5) errors.push(`Frame rate ${v.fps.toFixed(0)}fps is below ${s.label}'s ${s.minFps}fps minimum`);
  }
  return { errors, warnings };
}

export function fmtBytes(n: number): string {
  if (n >= GB) return `${(n / GB).toFixed(n % GB === 0 ? 0 : 1)} GB`;
  if (n >= MB) return `${(n / MB).toFixed(0)} MB`;
  return `${Math.max(1, Math.round(n / 1024))} KB`;
}

export function fmtDur(sec: number): string {
  const s = Math.round(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h ? `${h}h ${m}m` : m ? `${m}m ${r}s` : `${r}s`;
}

function aspectLabel(w: number, h: number) {
  const g = (a: number, b: number): number => (b ? g(b, a % b) : a);
  const d = g(w, h);
  const a = `${w / d}:${h / d}`;
  return a.length > 9 ? (w / h).toFixed(2) + ":1" : a;
}
