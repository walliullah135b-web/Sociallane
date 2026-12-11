import { describe, expect, it } from "vitest";
import { validateVideoForPlatform } from "@/lib/video/specs";
import { composeBody, lintContent, normalizeHashtag, similarity, xWeightedLength } from "@/lib/safety/content";

const vertical = { sizeBytes: 50 * 1024 * 1024, durationSec: 30, width: 1080, height: 1920, fps: 30, ext: "mp4" };

describe("platform video validation", () => {
  it("accepts a standard vertical clip everywhere", () => {
    for (const p of ["TIKTOK", "INSTAGRAM", "YOUTUBE", "FACEBOOK", "X"] as const) {
      const r = validateVideoForPlatform(p, { ...vertical, height: p === "X" ? 1200 : 1920, width: p === "X" ? 675 : 1080 });
      expect(r.errors, p).toEqual([]);
    }
  });
  it("rejects X videos over 140s and over 512MB", () => {
    const r = validateVideoForPlatform("X", { ...vertical, width: 1280, height: 720, durationSec: 200, sizeBytes: 600 * 1024 ** 2 });
    expect(r.errors.join(" ")).toMatch(/2m 20s/);
    expect(r.errors.join(" ")).toMatch(/512 MB/);
  });
  it("rejects unsupported containers and too-short Instagram reels", () => {
    expect(validateVideoForPlatform("INSTAGRAM", { ...vertical, ext: "webm" }).errors[0]).toMatch(/does not accept \.webm/);
    expect(validateVideoForPlatform("INSTAGRAM", { ...vertical, durationSec: 2 }).errors[0]).toMatch(/at least 3s/);
  });
  it("warns about horizontal video on vertical-first platforms and long YouTube videos", () => {
    expect(validateVideoForPlatform("TIKTOK", { ...vertical, width: 1920, height: 1080 }).warnings[0]).toMatch(/9:16/);
    expect(validateVideoForPlatform("YOUTUBE", { ...vertical, durationSec: 20 * 60 }).warnings[0]).toMatch(/phone-verified/);
  });
  it("respects per-creator duration overrides (TikTok creator_info)", () => {
    expect(validateVideoForPlatform("TIKTOK", { ...vertical, durationSec: 120 }, { maxDurationOverride: 60 }).errors[0]).toMatch(/allows up to 1m 0s/);
  });
  it("flags unknown metadata", () => {
    expect(validateVideoForPlatform("YOUTUBE", { ...vertical, durationSec: null }).errors[0]).toMatch(/not been analysed/);
  });
});

describe("content lint", () => {
  it("enforces X's 280 weighted characters", () => {
    expect(lintContent("X", { caption: "a".repeat(281) }).errors[0]).toMatch(/280/);
    expect(lintContent("X", { caption: "a".repeat(250) }).errors).toEqual([]);
    expect(xWeightedLength("see https://example.com/a/very/long/path/that/is/long")).toBe(4 + 23);
  });
  it("requires a YouTube title and blocks angle brackets", () => {
    expect(lintContent("YOUTUBE", { caption: "x" }).errors[0]).toMatch(/requires a title/);
    expect(lintContent("YOUTUBE", { title: "<b>hi</b>" }).errors.join()).toMatch(/< or >/);
  });
  it("blocks engagement bait and warns on clickbait", () => {
    expect(lintContent("INSTAGRAM", { caption: "Follow for follow!" }).errors.join()).toMatch(/Engagement bait/);
    expect(lintContent("INSTAGRAM", { caption: "You won't believe this" }).warnings.join()).toMatch(/clickbait/);
  });
  it("validates hashtags and their count", () => {
    expect(lintContent("X", { caption: "hi", hashtags: ["#a", "#b", "#c", "#d", "#e", "#f"] }).errors.join()).toMatch(/at most 5/);
    expect(lintContent("TIKTOK", { caption: "hi", hashtags: ["#ok", "#not ok!"] }).errors.join()).toMatch(/Invalid hashtags/);
    expect(normalizeHashtag("  ##Cooking ")).toBe("#Cooking");
    expect(normalizeHashtag("#café_2026")).toBe("#café_2026");
    expect(normalizeHashtag("#<script>")).toBeNull();
  });
  it("composes the body the platform will receive", () => {
    expect(composeBody("TIKTOK", { caption: "Hello", hashtags: ["#a", "#b"] })).toBe("Hello\n\n#a #b");
    expect(composeBody("YOUTUBE", { caption: "c", description: "desc", hashtags: [] })).toBe("desc");
  });
  it("measures caption similarity", () => {
    expect(similarity("Morning run along the river today", "Morning run along the river today!")).toBeGreaterThan(0.8);
    expect(similarity("Baking sourdough bread", "Fixing a bicycle chain")).toBe(0);
  });
});
