import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { mkdir, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { prisma } from "@/lib/db";
import { resetEnvCache } from "@/lib/env";
import { storage } from "@/lib/storage";
import { initUpload } from "@/lib/services/videos";
import { applyRetention, cleanupTempFiles } from "@/lib/maintenance";
import { __resetAdapters, __setAdapterForTests } from "@/lib/platforms";
import { runPublishPass } from "@/lib/publishing/engine";
import { fakeAdapter, makeAccount, makePost, makeUser, makeVideo, migrateTestDb, resetDb } from "./helpers";

const DAY = 24 * 3600_000;
const saved = { ...process.env };
beforeAll(() => migrateTestDb());
beforeEach(() => resetDb());
afterEach(() => {
  process.env = { ...saved };
  resetEnvCache();
  __resetAdapters();
});

describe("disk-space guard", () => {
  it("refuses uploads that would eat into the free-space reserve", async () => {
    process.env.MIN_FREE_DISK_MB = String(10 ** 9); // 1 PB reserve: always "full"
    resetEnvCache();
    const u = await makeUser();
    await expect(initUpload(u.id, { filename: "a.mp4", size: 1000, contentType: "video/mp4" }, "http://localhost:3000")).rejects.toThrow(/disk space/);
    expect(await prisma.video.count()).toBe(0);
  });
  it("enforces the optional server-wide storage cap", async () => {
    process.env.MIN_FREE_DISK_MB = "0";
    process.env.STORAGE_TOTAL_LIMIT_GB = "0.001"; // ~1 MB
    resetEnvCache();
    const u = await makeUser();
    await expect(initUpload(u.id, { filename: "a.mp4", size: 5_000_000, contentType: "video/mp4" }, "http://localhost:3000")).rejects.toThrow(/total video storage limit/);
  });
  it("plans a chunked upload for large local files", async () => {
    process.env.MIN_FREE_DISK_MB = "0";
    process.env.LOCAL_UPLOAD_PART_MB = "8";
    resetEnvCache();
    const u = await makeUser();
    const { videoId, plan } = await initUpload(u.id, { filename: "big.mp4", size: 20 * 1024 * 1024, contentType: "video/mp4" }, "http://localhost:3000");
    expect(plan.mode).toBe("multipart");
    if (plan.mode !== "multipart") return;
    expect(plan.parts).toHaveLength(3);
    expect(plan.parts[0].url).toBe(`http://localhost:3000/api/videos/${videoId}/upload?uploadId=${plan.uploadId}&part=1`);
    expect((await prisma.video.findUniqueOrThrow({ where: { id: videoId } })).uploadId).toBe(plan.uploadId);
  });
});

describe("retention", () => {
  async function setup(postStatus: "PUBLISHED" | "SCHEDULED", ageDays: number) {
    const u = await makeUser();
    const acc = await makeAccount(u.id, "YOUTUBE");
    const v = await makeVideo(u.id, { thumbnailKey: `u/${u.id}/t/thumb.jpg` });
    await storage().put(v.thumbnailKey!, Buffer.from("jpg"), "image/jpeg");
    const p = await makePost(u.id, v.id, acc.id, "YOUTUBE", { status: postStatus, publishedAt: postStatus === "PUBLISHED" ? new Date() : null, remoteId: "r1" });
    await prisma.$executeRaw`UPDATE "Post" SET "updatedAt" = now() - make_interval(days => ${ageDays}::int) WHERE id = ${p.id}`;
    return { u, v, p };
  }

  it("deletes the file of a video whose posts all finished long ago, keeping history", async () => {
    process.env.VIDEO_RETENTION_DAYS = "30";
    resetEnvCache();
    const { u, v, p } = await setup("PUBLISHED", 31);
    await applyRetention();
    const after = await prisma.video.findUniqueOrThrow({ where: { id: v.id } });
    expect(after.deletedAt).not.toBeNull();
    expect(await storage().head(v.storageKey)).toBeNull();
    expect(await storage().head(v.thumbnailKey!)).toBeNull();
    expect((await prisma.post.findUniqueOrThrow({ where: { id: p.id } })).status).toBe("PUBLISHED");
    expect(await prisma.notification.count({ where: { userId: u.id, type: "storage_cleanup" } })).toBe(1);
  });

  it("keeps videos with recent or upcoming posts, never-scheduled videos, and everything when disabled", async () => {
    process.env.VIDEO_RETENTION_DAYS = "30";
    resetEnvCache();
    const recent = await setup("PUBLISHED", 5);
    const upcoming = await setup("SCHEDULED", 60);
    const lonely = await makeVideo(recent.u.id);
    await prisma.$executeRaw`UPDATE "Video" SET "createdAt" = now() - interval '400 days'`;
    await applyRetention();
    for (const id of [recent.v.id, upcoming.v.id, lonely.id]) expect((await prisma.video.findUniqueOrThrow({ where: { id } })).deletedAt).toBeNull();

    process.env.VIDEO_RETENTION_DAYS = "0";
    resetEnvCache();
    const old = await setup("PUBLISHED", 400);
    expect(await applyRetention()).toBe(0);
    expect((await prisma.video.findUniqueOrThrow({ where: { id: old.v.id } })).deletedAt).toBeNull();
  });
});

describe("temporary files", () => {
  it("removes stale job temp dirs and abandoned upload parts only", async () => {
    const stale = path.join(tmpdir(), "sl-probe-stale-test");
    const fresh = path.join(tmpdir(), "sl-ai-fresh-test");
    const parts = path.join(path.resolve(process.env.LOCAL_STORAGE_DIR!), ".parts", "abandonedUpload1");
    for (const d of [stale, fresh, parts]) await mkdir(d, { recursive: true });
    await writeFile(path.join(parts, "1"), "x");
    const old = new Date(Date.now() - 3 * DAY);
    await utimes(stale, old, old);
    await utimes(parts, old, old);
    await cleanupTempFiles();
    await expect(stat(stale)).rejects.toThrow();
    await expect(stat(parts)).rejects.toThrow();
    expect((await stat(fresh)).isDirectory()).toBe(true);
  });
});

describe("publishing with a missing file", () => {
  it("fails clearly instead of retrying when the video file is gone (e.g. after a restore)", async () => {
    const u = await makeUser();
    const acc = await makeAccount(u.id, "INSTAGRAM");
    const v = await makeVideo(u.id);
    await storage().delete(v.storageKey);
    const post = await makePost(u.id, v.id, acc.id, "INSTAGRAM");
    const { adapter, calls } = fakeAdapter("INSTAGRAM", [() => ({ kind: "published", remoteId: "x" }) as never]);
    __setAdapterForTests("INSTAGRAM", adapter);
    await runPublishPass("w1", 1);
    const after = await prisma.post.findUniqueOrThrow({ where: { id: post.id } });
    expect(after.status).toBe("FAILED");
    expect(after.lastError).toMatch(/file is missing/);
    expect(calls).toHaveLength(0);
  });
});
