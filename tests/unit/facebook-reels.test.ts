import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { fakeCtx, mockFetch } from "./fetch-mock";
import { resetEnvCache } from "@/lib/env";

// Simulated Meta API only: no request leaves this machine.
beforeAll(() => {
  Object.assign(process.env, { META_APP_ID: "m", META_APP_SECRET: "ms", SOCIALLANE_DESKTOP: "1" });
  resetEnvCache();
});
afterEach(() => vi.unstubAllGlobals());

const MB = 1024 * 1024;

describe("Facebook Reels direct upload (Mac app)", async () => {
  const { facebook, reelEligible } = await import("@/lib/platforms/facebook");
  const { instagram } = await import("@/lib/platforms/instagram");

  it("starts a reel, uploads the bytes in chunks to rupload, then publishes once", async () => {
    const size = 40 * MB;
    const calls = mockFetch([
      ["POST", /\/ext1\/video_reels$/, (c) => (String(c.body).includes("upload_phase=start") ? { json: { video_id: "r1", upload_url: "https://rupload.facebook.com/video-upload/v26.0/r1" } } : { json: { success: true } })],
      ["POST", /rupload\.facebook\.com\/video-upload\/[^/]+\/r1$/, () => ({ json: { success: true } })],
    ]);
    const { ctx } = fakeCtx({ size });
    const out = await facebook.publish(ctx);
    expect(out).toEqual({ status: "processing", remoteId: "r1", checkAfterSec: 30 });
    const ups = calls.filter((c) => c.url.includes("rupload"));
    expect(ups.map((c) => c.headers.offset)).toEqual(["0", String(32 * MB)]);
    expect(ups.every((c) => c.headers.authorization === "OAuth tok" && c.headers.file_size === String(size))).toBe(true);
    const finish = calls.find((c) => String(c.body).includes("upload_phase=finish"));
    expect(String(finish!.body)).toContain("video_state=PUBLISHED");
    expect(calls.some((c) => String(c.body).includes("file_url"))).toBe(false); // never asks Meta to download from this Mac
    expect(ctx.state).toMatchObject({ fbVideoId: "r1" });
  });

  it("resumes an interrupted upload at the saved offset", async () => {
    const calls = mockFetch([
      ["POST", /rupload/, () => ({ json: { success: true } })],
      ["POST", /video_reels$/, () => ({ json: { success: true } })],
    ]);
    const { ctx } = fakeCtx({ size: 40 * MB, state: { fbReelId: "r2", fbReelOffset: 32 * MB } });
    await facebook.publish(ctx);
    expect(calls.filter((c) => c.url.includes("rupload")).map((c) => c.headers.offset)).toEqual([String(32 * MB)]);
    expect(calls.some((c) => String(c.body).includes("upload_phase=start"))).toBe(false);
  });

  it("never repeats a publish call whose outcome is unknown", async () => {
    mockFetch([]);
    const { ctx } = fakeCtx({ state: { fbReelId: "r3", fbReelUploaded: true, finalCallStartedAt: "2026-01-01" } });
    await expect(facebook.publish(ctx)).rejects.toMatchObject({ kind: "UNKNOWN_OUTCOME" });
  });

  it("explains that non-vertical or long videos can't be Reels", async () => {
    mockFetch([]);
    const { ctx } = fakeCtx();
    (ctx.video as { width: number }).width = 1920;
    (ctx.video as { height: number }).height = 1080;
    await expect(facebook.publish(ctx)).rejects.toThrow(/vertical \(9:16\)/);
    expect(reelEligible({ width: 1080, height: 1920, durationSec: 91 })).toBe(false);
    expect(reelEligible({ width: 1080, height: 1920, durationSec: 30 })).toBe(true);
  });

  it("Instagram says plainly that it is not available on the Mac yet", async () => {
    mockFetch([["GET", /content_publishing_limit/, () => ({ json: { data: [] } })]]);
    const { ctx } = fakeCtx();
    await expect(instagram.publish(ctx)).rejects.toThrow(/not available in SocialLane for Mac yet/);
  });
});
