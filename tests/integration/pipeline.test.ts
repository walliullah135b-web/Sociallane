import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { readFile, rm, writeFile } from "node:fs/promises";
import { prisma } from "@/lib/db";
import { storage } from "@/lib/storage";
import { completeUpload, deleteVideo, initUpload, probeVideoJob, analyzeVideoJob, requestAnalysis } from "@/lib/services/videos";
import { claimJobs, completeJob } from "@/lib/jobs";
import { __setAiProviderForTests } from "@/lib/ai";
import { makeAccount, makePost, makeTestVideoFile, makeUser, migrateTestDb, resetDb } from "./helpers";

const SAMPLE = "/tmp/sociallane-test-media/sample.mp4";

beforeAll(async () => {
  migrateTestDb();
  makeTestVideoFile(SAMPLE, { seconds: 4, w: 360, h: 640 });
  await rm(process.env.LOCAL_STORAGE_DIR!, { recursive: true, force: true });
});
beforeEach(() => resetDb());
afterEach(() => __setAiProviderForTests(undefined));

async function upload(userId: string, file = SAMPLE, name = "trip.mp4") {
  const bytes = await readFile(file);
  const { videoId, plan } = await initUpload(userId, { filename: name, size: bytes.length, contentType: "video/mp4" }, "http://localhost:3000");
  expect(plan.mode).toBe("single");
  const v = await prisma.video.findUniqueOrThrow({ where: { id: videoId } });
  await storage().put(v.pendingStorageKey ?? v.storageKey, bytes, "video/mp4"); // what the browser PUT does
  return completeUpload(userId, videoId, {});
}

describe("video pipeline", () => {
  it("uploads, probes with ffprobe, hashes and thumbnails a real video", async () => {
    const user = await makeUser();
    const v = await upload(user.id);
    expect(v.status).toBe("PROCESSING");
    const [job] = await claimJobs("w", 5);
    expect(job.type).toBe("video.probe");
    await probeVideoJob(v.id);
    await completeJob(job);
    const ready = await prisma.video.findUniqueOrThrow({ where: { id: v.id } });
    expect(ready.status).toBe("READY");
    expect(ready.width).toBe(360);
    expect(ready.height).toBe(640);
    expect(ready.durationSec).toBeGreaterThan(3.5);
    expect(ready.fps).toBeCloseTo(30, 0);
    expect(ready.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(await storage().head(ready.thumbnailKey!)).not.toBeNull();
  });

  it("rejects files that are not really videos, even with a video extension", async () => {
    const user = await makeUser();
    const fake = "/tmp/sociallane-test-media/fake.mp4";
    await writeFile(fake, "<html><script>alert(1)</script></html>".repeat(20));
    const v = await upload(user.id, fake, "evil.mp4");
    await probeVideoJob(v.id);
    const failed = await prisma.video.findUniqueOrThrow({ where: { id: v.id } });
    expect(failed.status).toBe("FAILED");
    expect(failed.statusReason).toMatch(/Not a valid video/);
    expect(await storage().head(failed.storageKey)).toBeNull(); // removed from storage
  });

  it("validates type and size before accepting an upload", async () => {
    const user = await makeUser();
    await expect(initUpload(user.id, { filename: "x.exe", size: 10, contentType: "video/mp4" }, "")).rejects.toThrow(/Unsupported file type/);
    await expect(initUpload(user.id, { filename: "x.mp4", size: 10, contentType: "text/html" }, "")).rejects.toThrow(/Unsupported content type/);
    await expect(initUpload(user.id, { filename: "x.mp4", size: 1e13, contentType: "video/mp4" }, "")).rejects.toThrow(/upload limit/);
  });

  it("rejects an incomplete upload", async () => {
    const user = await makeUser();
    const { videoId } = await initUpload(user.id, { filename: "a.mp4", size: 1000, contentType: "video/mp4" }, "");
    const v = await prisma.video.findUniqueOrThrow({ where: { id: videoId } });
    await storage().put(v.storageKey, Buffer.alloc(10), "video/mp4");
    await expect(completeUpload(user.id, videoId, {})).rejects.toThrow(/incomplete/);
  });

  it("replacing a video sends scheduled posts back for approval", async () => {
    const user = await makeUser();
    const acc = await makeAccount(user.id, "INSTAGRAM");
    const v = await upload(user.id);
    await probeVideoJob(v.id);
    const post = await makePost(user.id, v.id, acc.id, "INSTAGRAM", { scheduledAt: new Date(Date.now() + 86400_000) });
    const bytes = await readFile(SAMPLE);
    const { plan } = await initUpload(user.id, { filename: "new.mp4", size: bytes.length, contentType: "video/mp4", replaceVideoId: v.id }, "");
    expect(plan.mode).toBe("single");
    const mid = await prisma.video.findUniqueOrThrow({ where: { id: v.id } });
    await storage().put(mid.pendingStorageKey!, bytes, "video/mp4");
    await completeUpload(user.id, v.id, {});
    const p = await prisma.post.findUniqueOrThrow({ where: { id: post.id } });
    expect(p.status).toBe("AWAITING_APPROVAL");
    expect(p.approvedAt).toBeNull();
    expect(await storage().head(mid.storageKey)).toBeNull(); // old file cleaned up
  });

  it("deleting a video keeps publishing history but removes the file", async () => {
    const user = await makeUser();
    const acc = await makeAccount(user.id, "INSTAGRAM");
    const v = await upload(user.id);
    await probeVideoJob(v.id);
    await makePost(user.id, v.id, acc.id, "INSTAGRAM", { status: "PUBLISHED", publishedAt: new Date() });
    const v2 = await prisma.video.findUniqueOrThrow({ where: { id: v.id } });
    await deleteVideo(user.id, v.id);
    const after = await prisma.video.findUniqueOrThrow({ where: { id: v.id } });
    expect(after.deletedAt).not.toBeNull();
    expect(await storage().head(v2.storageKey)).toBeNull();
    expect(await prisma.post.count({ where: { videoId: v.id, status: "PUBLISHED" } })).toBe(1);
  });

  it("AI analysis sees real frames and stores normalised suggestions", async () => {
    const user = await makeUser();
    const seen: number[] = [];
    __setAiProviderForTests({
      name: "fake",
      model: "fake-1",
      async analyze(input) {
        for (const f of input.framePaths) seen.push((await readFile(f.path)).length);
        expect(input.durationSec).toBeGreaterThan(3);
        expect(input.userNotes).toBe("Test pattern from my camera");
        return {
          summary: "Colour test pattern with a moving counter",
          titles: ["Colour bars test", "Colour bars test", "Signal check", "Calibration clip", "Test pattern", "Extra"],
          captions: ["Checking the camera #test", "Two", "Three"],
          hashtags: ["#testpattern", "#fyp", "calibration"],
          description: "A short test pattern clip.",
        };
      },
    });
    const v = await upload(user.id);
    await probeVideoJob(v.id);
    await requestAnalysis(user.id, v.id, "Test pattern from my camera");
    await analyzeVideoJob(v.id, "Test pattern from my camera");
    expect(seen).toHaveLength(8);
    expect(seen.every((s) => s > 1000)).toBe(true); // real JPEG frames
    const s = await prisma.aiSuggestion.findFirstOrThrow({ where: { videoId: v.id } });
    expect(s.titles).toEqual(["Colour bars test", "Signal check", "Calibration clip", "Test pattern", "Extra"]);
    expect(s.hashtags).toEqual(["#testpattern", "#calibration"]);
    expect(s.captions[0]).toBe("Checking the camera");
    expect((await prisma.video.findUniqueOrThrow({ where: { id: v.id } })).aiStatus).toBe("DONE");
  });
});
