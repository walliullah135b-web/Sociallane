import type { Platform } from "@prisma/client";
import { isoWeekKey, localDateKey } from "../time";

/**
 * Publishing-frequency safety rules. Pure functions: easy to test and used both
 * when the user schedules (to block/warn) and by the worker right before
 * publishing (defence in depth).
 */
export interface LimitPolicy {
  platform: Platform;
  dailyLimit: number;
  weeklyLimit: number;
  minIntervalMinutes: number;
}

// Ceilings imposed by the platforms themselves (per account, rolling 24h).
// The user's own limits are normally far lower; these are the absolute caps.
export const PLATFORM_DAILY_CEILING: Record<Platform, number> = {
  INSTAGRAM: 100, // content_publishing_limit (check live quota per account)
  TIKTOK: 15, // approximate per-creator Direct Post cap shared across all apps
  FACEBOOK: 30,
  YOUTUBE: 50,
  X: 100,
};

export const LIMIT_BOUNDS = { daily: [1, 50], weekly: [1, 300], interval: [5, 24 * 60] } as const;

export interface Slot {
  id: string; // post id or a temp id for candidates
  accountId: string;
  videoId: string;
  at: Date;
}

export interface SlotVerdict {
  errors: string[];
  warnings: string[];
}

export function evaluateSlots(
  candidates: Slot[],
  existing: Slot[],
  policies: Map<string, LimitPolicy>,
  tz: string,
  now = new Date(),
): Map<string, SlotVerdict> {
  const result = new Map<string, SlotVerdict>();
  const candidateIds = new Set(candidates.map((c) => c.id));
  // Everything that will exist if the candidates are saved (edited posts replace their old version).
  const all = [...existing.filter((e) => !candidateIds.has(e.id)), ...candidates];

  for (const c of candidates) {
    const v: SlotVerdict = { errors: [], warnings: [] };
    result.set(c.id, v);
    const p = policies.get(c.accountId);
    if (!p) {
      v.errors.push("Unknown account");
      continue;
    }
    if (c.at.getTime() < now.getTime() + 60_000) v.errors.push("Scheduled time must be at least 1 minute in the future");

    const sameAccount = all.filter((o) => o.accountId === c.accountId && o.id !== c.id);
    const minGap = p.minIntervalMinutes * 60_000;
    const tooClose = sameAccount.filter((o) => Math.abs(o.at.getTime() - c.at.getTime()) < minGap);
    if (tooClose.length)
      v.errors.push(`Conflicts with ${tooClose.length} other post(s) on this account within ${p.minIntervalMinutes} minutes`);

    const day = localDateKey(c.at, tz);
    const dayCount = 1 + sameAccount.filter((o) => localDateKey(o.at, tz) === day).length;
    if (dayCount > p.dailyLimit) v.errors.push(`Daily limit reached: ${dayCount} posts on ${day} (your limit is ${p.dailyLimit})`);
    else if (dayCount === p.dailyLimit && p.dailyLimit > 1) v.warnings.push(`This fills your daily limit for ${day}`);

    const week = isoWeekKey(c.at, tz);
    const weekCount = 1 + sameAccount.filter((o) => isoWeekKey(o.at, tz) === week).length;
    if (weekCount > p.weeklyLimit) v.errors.push(`Weekly limit reached: ${weekCount} posts in week ${week} (your limit is ${p.weeklyLimit})`);

    const rolling = 1 + sameAccount.filter((o) => Math.abs(o.at.getTime() - c.at.getTime()) < 24 * 3600_000).length;
    const ceiling = PLATFORM_DAILY_CEILING[p.platform];
    if (rolling > ceiling) v.errors.push(`Exceeds ${p.platform}'s limit of ${ceiling} posts per 24 hours`);

    // Same video pushed to several accounts on the same platform in a short window looks like spam.
    const crossPosts = all.filter(
      (o) => o.id !== c.id && o.videoId === c.videoId && o.accountId !== c.accountId &&
        policies.get(o.accountId)?.platform === p.platform && Math.abs(o.at.getTime() - c.at.getTime()) < 6 * 3600_000,
    );
    if (crossPosts.length >= 1)
      v.warnings.push(`The same video is going to ${crossPosts.length + 1} ${p.platform} accounts within 6 hours; platforms may treat this as duplicate content`);

    if (p.minIntervalMinutes < 60) v.warnings.push("Posting more often than hourly on one account is unusually frequent");
  }
  return result;
}

export function clampLimit(kind: keyof typeof LIMIT_BOUNDS, value: number): number {
  const [lo, hi] = LIMIT_BOUNDS[kind];
  return Math.min(hi, Math.max(lo, Math.round(value)));
}
