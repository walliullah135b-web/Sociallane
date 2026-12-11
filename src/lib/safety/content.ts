import type { Platform } from "@prisma/client";
import { PLATFORM_SPECS } from "../video/specs";

/**
 * Content quality & compliance lint. Errors block scheduling; warnings are
 * shown to the user who decides. This never rewrites user content silently.
 */
export interface ContentInput {
  title?: string;
  caption?: string;
  description?: string;
  hashtags?: string[];
}

export function normalizeHashtag(tag: string): string | null {
  const t = tag.trim().replace(/^#+/, "").replace(/\s+/g, "");
  if (!t) return null;
  if (!/^[\p{L}\p{N}_]{1,100}$/u.test(t)) return null;
  return `#${t}`;
}

/** Text that will actually be sent as the post body for the platform. */
export function composeBody(platform: Platform, c: ContentInput): string {
  const tags = (c.hashtags ?? []).join(" ");
  const base = platform === "YOUTUBE" ? (c.description ?? c.caption ?? "") : (c.caption ?? "");
  return [base.trim(), tags].filter(Boolean).join("\n\n");
}

/** X counts URLs as 23 characters and most CJK/emoji as 2. Approximate weighting. */
export function xWeightedLength(text: string): number {
  const withUrls = text.replace(/https?:\/\/\S+/g, "x".repeat(23));
  let n = 0;
  for (const ch of withUrls) n += /[ᄀ-￿\u{1F000}-\u{1FFFF}]/u.test(ch) && !/[ -⁯]/.test(ch) ? 2 : 1;
  return n;
}

const CLICKBAIT = [/you won'?t believe/i, /gone wrong/i, /\bshocking\b/i, /\(not clickbait\)/i, /\b100% guaranteed\b/i, /\bmust watch\b/i];
const ENGAGEMENT_BAIT = [/\blike (and|&) share\b/i, /\bfollow for follow\b/i, /\bf4f\b/i, /\bl4l\b/i, /\bsub4sub\b/i, /\btag \d+ friends\b/i];

export function lintContent(platform: Platform, c: ContentInput): { errors: string[]; warnings: string[] } {
  const s = PLATFORM_SPECS[platform];
  const errors: string[] = [];
  const warnings: string[] = [];
  const title = c.title?.trim() ?? "";
  const tags = c.hashtags ?? [];
  const body = composeBody(platform, c);

  if (s.needsTitle && !title) errors.push(`${s.label} requires a title`);
  if (s.titleMax && title.length > s.titleMax) errors.push(`Title is ${title.length} characters; ${s.label} allows ${s.titleMax}`);
  if (platform === "YOUTUBE" && /[<>]/.test(title + (c.description ?? ""))) errors.push("YouTube titles and descriptions cannot contain < or >");

  const len = platform === "X" ? xWeightedLength(body) : body.length;
  if (len > s.captionMax) errors.push(`Text is ${len} characters; ${s.label} allows ${s.captionMax}${platform === "X" ? " (longer posts need X Premium)" : ""}`);
  if (!body.trim() && !title) warnings.push("The post has no caption or description");

  const invalid = tags.filter((t) => !normalizeHashtag(t));
  if (invalid.length) errors.push(`Invalid hashtags: ${invalid.join(", ")}`);
  if (tags.length > s.maxHashtags) errors.push(`${tags.length} hashtags; ${s.label} allows at most ${s.maxHashtags}`);
  const lower = tags.map((t) => t.toLowerCase());
  if (new Set(lower).size !== lower.length) warnings.push("Duplicate hashtags");
  if (tags.length > 8 && platform !== "INSTAGRAM") warnings.push("Many hashtags can look like keyword stuffing; 3–5 relevant ones usually read better");

  const all = `${title} ${body}`;
  if (CLICKBAIT.some((r) => r.test(all))) warnings.push("Wording looks like clickbait. Make sure the title accurately describes the video");
  if (ENGAGEMENT_BAIT.some((r) => r.test(all))) errors.push("Engagement bait (e.g. 'follow for follow', 'tag 5 friends') violates platform spam policies");
  const letters = title.replace(/[^\p{L}]/gu, "");
  if (letters.length >= 12 && letters === letters.toUpperCase()) warnings.push("All-caps titles can read as spammy");
  if ((all.match(/!{3,}/g) ?? []).length) warnings.push("Repeated exclamation marks can read as spammy");

  return { errors, warnings };
}

/** Jaccard similarity on word sets; used to warn about repetitive captions. */
export function similarity(a: string, b: string): number {
  const wa = new Set(a.toLowerCase().split(/\W+/).filter((w) => w.length > 2));
  const wb = new Set(b.toLowerCase().split(/\W+/).filter((w) => w.length > 2));
  if (!wa.size || !wb.size) return 0;
  let inter = 0;
  for (const w of wa) if (wb.has(w)) inter++;
  return inter / (wa.size + wb.size - inter);
}
