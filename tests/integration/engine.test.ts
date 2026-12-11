import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { __resetAdapters, __setAdapterForTests } from "@/lib/platforms";
import { claimDuePosts, processPost, runPublishPass } from "@/lib/publishing/engine";
import { PublishError, transient, permanent, authError } from "@/lib/publishing/errors";
import { retryPost, setWorkspacePaused } from "@/lib/services/posts";
import { fakeAdapter, makeAccount, makePost, makeUser, makeVideo, migrateTestDb, resetDb } from "./helpers";

beforeAll(() => migrateTestDb());
beforeEach(() => resetDb());
afterEach(() => __resetAdapters());

async function setup(platform: "INSTAGRAM" | "X" | "YOUTUBE" = "INSTAGRAM", userOver = {}) {
  const user = await makeUser({ defaultMinInterval: 60, ...userOver });
  const acc = await makeAccount(user.id, platform);
  const video = await makeVideo(user.id, platform === "X" ? { width: 720, height: 1200 } : {});
  return { user, acc, video };
}

describe("publishing engine", () => {
  it("publishes a due, approved post and only marks it published on confirmation", async () => {
    const { user, acc, video } = await setup();
    const { adapter, calls } = fakeAdapter("INSTAGRAM", [
      async (ctx) => {
        await ctx.saveState({ igContainerId: "c1" });
        return { status: "processing", checkAfterSec: 5 };
      },
      () => ({ status: "processing", checkAfterSec: 5 }),
      () => ({ status: "published", remoteId: "m1", url: "https://instagram.com/p/m1" }),
    ]);
    __setAdapterForTests("INSTAGRAM", adapter);
    const post = await makePost(user.id, video.id, acc.id, "INSTAGRAM");

    await runPublishPass("w1", 2);
    let p = await prisma.post.findUniqueOrThrow({ where: { id: post.id } });
    expect(p.status).toBe("PUBLISHING");
    expect(p.publishedAt).toBeNull();
    expect((p.remoteState as any).igContainerId).toBe("c1");

    for (let i = 0; i < 2; i++) {
      await prisma.post.update({ where: { id: post.id }, data: { nextAttemptAt: new Date(Date.now() - 1) } });
      await runPublishPass("w1", 2);
    }
    p = await prisma.post.findUniqueOrThrow({ where: { id: post.id } });
    expect(p.status).toBe("PUBLISHED");
    expect(p.remoteUrl).toBe("https://instagram.com/p/m1");
    expect(p.attempts).toBe(1); // status checks are not publish attempts
    expect(calls.map((c) => c.kind)).toEqual(["publish", "status", "status"]);
    expect(await prisma.notification.count({ where: { userId: user.id, type: "post_published" } })).toBe(1);
  });

  it("does not publish posts scheduled in the future or unapproved posts", async () => {
    const { user, acc, video } = await setup();
    const { adapter, calls } = fakeAdapter("INSTAGRAM", [() => ({ status: "published", remoteId: "x" })]);
    __setAdapterForTests("INSTAGRAM", adapter);
    await makePost(user.id, video.id, acc.id, "INSTAGRAM", { scheduledAt: new Date(Date.now() + 3600_000) });
    const v2 = await makeVideo(user.id);
    const unapproved = await makePost(user.id, v2.id, acc.id, "INSTAGRAM", { approvedAt: null });
    await runPublishPass("w1", 2);
    expect(calls).toHaveLength(0);
    expect((await prisma.post.findUniqueOrThrow({ where: { id: unapproved.id } })).status).toBe("AWAITING_APPROVAL");
  });

  it("retries transient failures with backoff and gives up after maxAttempts", async () => {
    const { user, acc, video } = await setup();
    const { adapter, calls } = fakeAdapter("INSTAGRAM", [() => { throw transient("503 from platform"); }]);
    __setAdapterForTests("INSTAGRAM", adapter);
    const post = await makePost(user.id, video.id, acc.id, "INSTAGRAM", { maxAttempts: 3 });
    for (let i = 0; i < 5; i++) {
      await prisma.post.updateMany({ where: { id: post.id, status: "SCHEDULED" }, data: { nextAttemptAt: new Date(Date.now() - 1) } });
      await runPublishPass("w1", 1);
    }
    const p = await prisma.post.findUniqueOrThrow({ where: { id: post.id } });
    expect(p.status).toBe("FAILED");
    expect(p.attempts).toBe(3);
    expect(calls).toHaveLength(3); // never retried beyond the limit
    expect(p.lastError).toMatch(/gave up after 3 attempts/);
  });

  it("schedules the retry in the future (exponential backoff), not immediately", async () => {
    const { user, acc, video } = await setup();
    __setAdapterForTests("INSTAGRAM", fakeAdapter("INSTAGRAM", [() => { throw new PublishError("RATE_LIMIT", "slow down", "429", 600); }]).adapter);
    const post = await makePost(user.id, video.id, acc.id, "INSTAGRAM");
    await runPublishPass("w1", 1);
    const p = await prisma.post.findUniqueOrThrow({ where: { id: post.id } });
    expect(p.status).toBe("SCHEDULED");
    expect(p.nextAttemptAt!.getTime() - Date.now()).toBeGreaterThan(590_000);
  });

  it("does not retry permanent failures, and pauses the account after repeated failures", async () => {
    const { user, acc } = await setup();
    const { adapter, calls } = fakeAdapter("INSTAGRAM", [() => { throw permanent("Media type not supported"); }]);
    __setAdapterForTests("INSTAGRAM", adapter);
    const posts = [];
    for (let i = 0; i < 4; i++) {
      const v = await makeVideo(user.id);
      posts.push(await makePost(user.id, v.id, acc.id, "INSTAGRAM", { scheduledAt: new Date(Date.now() - (10 - i) * 60_000) }));
    }
    // Disable pacing for this test so all are due at once.
    await prisma.socialAccount.update({ where: { id: acc.id }, data: { minIntervalMinutes: 5, dailyLimit: 50 } });
    for (let i = 0; i < 4; i++) {
      await prisma.post.updateMany({ where: { userId: user.id, status: "SCHEDULED" }, data: { nextAttemptAt: null } });
      await prisma.post.updateMany({ where: { userId: user.id }, data: { publishedAt: null } });
      await runPublishPass(`w${i}`, 1);
    }
    const statuses = (await prisma.post.findMany({ where: { userId: user.id }, orderBy: { scheduledAt: "asc" } })).map((p) => p.status);
    expect(statuses).toEqual(["FAILED", "FAILED", "FAILED", "PAUSED"]);
    expect(calls).toHaveLength(3);
    const a = await prisma.socialAccount.findUniqueOrThrow({ where: { id: acc.id } });
    expect(a.status).toBe("PAUSED");
    expect(await prisma.notification.count({ where: { userId: user.id, type: "safety_warning" } })).toBe(1);
  });

  it("marks the account for reconnection on auth errors and pauses its posts", async () => {
    const { user, acc, video } = await setup();
    __setAdapterForTests("INSTAGRAM", fakeAdapter("INSTAGRAM", [() => { throw authError("token revoked"); }]).adapter);
    const post = await makePost(user.id, video.id, acc.id, "INSTAGRAM");
    const later = await makePost(user.id, (await makeVideo(user.id)).id, acc.id, "INSTAGRAM", { scheduledAt: new Date(Date.now() + 86400_000) });
    await runPublishPass("w1", 1);
    expect((await prisma.post.findUniqueOrThrow({ where: { id: post.id } })).status).toBe("PAUSED");
    expect((await prisma.post.findUniqueOrThrow({ where: { id: later.id } })).status).toBe("PAUSED");
    expect((await prisma.socialAccount.findUniqueOrThrow({ where: { id: acc.id } })).status).toBe("NEEDS_REAUTH");
    expect(await prisma.notification.count({ where: { userId: user.id, type: "token_expired" } })).toBe(1);
  });

  it("one platform failing does not affect another", async () => {
    const user = await makeUser({ defaultMinInterval: 60 });
    const ig = await makeAccount(user.id, "INSTAGRAM");
    const yt = await makeAccount(user.id, "YOUTUBE");
    const video = await makeVideo(user.id);
    __setAdapterForTests("INSTAGRAM", fakeAdapter("INSTAGRAM", [() => { throw new Error("adapter crashed"); }]).adapter);
    __setAdapterForTests("YOUTUBE", fakeAdapter("YOUTUBE", [() => ({ status: "published", remoteId: "yt1" })]).adapter);
    const p1 = await makePost(user.id, video.id, ig.id, "INSTAGRAM");
    const p2 = await makePost(user.id, video.id, yt.id, "YOUTUBE", { title: "Park walk", options: { privacy: "public", madeForKids: false } });
    await runPublishPass("w1", 4);
    expect((await prisma.post.findUniqueOrThrow({ where: { id: p1.id } })).status).toBe("FAILED");
    expect((await prisma.post.findUniqueOrThrow({ where: { id: p2.id } })).status).toBe("PUBLISHED");
  });

  it("two workers never claim the same post (SKIP LOCKED)", async () => {
    const user = await makeUser();
    const posts = [];
    for (let i = 0; i < 12; i++) {
      const acc = await makeAccount(user.id, "INSTAGRAM");
      const v = await makeVideo(user.id);
      posts.push(await makePost(user.id, v.id, acc.id, "INSTAGRAM"));
    }
    const results = await Promise.all(["a", "b", "c", "d"].map((w) => claimDuePosts(w, 5)));
    const all = results.flat();
    expect(all).toHaveLength(12);
    expect(new Set(all).size).toBe(12);
  });

  it("publishes each post exactly once with concurrent workers", async () => {
    const user = await makeUser();
    let published = 0;
    const { adapter } = fakeAdapter("INSTAGRAM", [async () => {
      published++;
      await new Promise((r) => setTimeout(r, 30));
      return { status: "published", remoteId: `r${published}` };
    }]);
    __setAdapterForTests("INSTAGRAM", adapter);
    for (let i = 0; i < 8; i++) {
      const acc = await makeAccount(user.id, "INSTAGRAM");
      await makePost(user.id, (await makeVideo(user.id)).id, acc.id, "INSTAGRAM");
    }
    await Promise.all([runPublishPass("w1", 3), runPublishPass("w2", 3), runPublishPass("w3", 3)]);
    expect(published).toBe(8);
    expect(await prisma.post.count({ where: { status: "PUBLISHED" } })).toBe(8);
  });

  it("recovers after a worker crash: lease expires and work resumes from checkpoints", async () => {
    const { user, acc, video } = await setup();
    const post = await makePost(user.id, video.id, acc.id, "INSTAGRAM", {
      status: "PUBLISHING",
      attempts: 1,
      lockedBy: "dead-worker",
      lockedUntil: new Date(Date.now() - 1000), // lease expired
      remoteState: { ytUploadUrl: "https://upload/session", publishingStartedAt: new Date().toISOString() },
    });
    const { adapter, calls } = fakeAdapter("INSTAGRAM", [() => ({ status: "published", remoteId: "resumed" })]);
    __setAdapterForTests("INSTAGRAM", adapter);
    // Not claimable while the lease is valid:
    await prisma.post.update({ where: { id: post.id }, data: { lockedUntil: new Date(Date.now() + 60_000) } });
    expect(await claimDuePosts("w2", 5)).toEqual([]);
    await prisma.post.update({ where: { id: post.id }, data: { lockedUntil: new Date(Date.now() - 1) } });
    await runPublishPass("w2", 2);
    expect(calls[0].state.ytUploadUrl).toBe("https://upload/session"); // resumed, not restarted
    expect((await prisma.post.findUniqueOrThrow({ where: { id: post.id } })).status).toBe("PUBLISHED");
  });

  it("unknown outcomes fail safely and require explicit confirmation to retry", async () => {
    const { user, acc, video } = await setup("X");
    __setAdapterForTests("X", fakeAdapter("X", [() => { throw new PublishError("UNKNOWN_OUTCOME", "timeout while creating post"); }]).adapter);
    const post = await makePost(user.id, video.id, acc.id, "X");
    await runPublishPass("w1", 1);
    const p = await prisma.post.findUniqueOrThrow({ where: { id: post.id } });
    expect(p.status).toBe("FAILED");
    expect(p.errorKind).toBe("UNKNOWN_OUTCOME");
    await expect(retryPost(user.id, post.id, false)).rejects.toThrow(/may already have been published/);
    await retryPost(user.id, post.id, true);
    expect((await prisma.post.findUniqueOrThrow({ where: { id: post.id } })).status).toBe("SCHEDULED");
  });

  it("does not auto-publish posts that missed their slot by hours (e.g. after a long outage)", async () => {
    const { user, acc, video } = await setup();
    const { adapter, calls } = fakeAdapter("INSTAGRAM", [() => ({ status: "published", remoteId: "x" })]);
    __setAdapterForTests("INSTAGRAM", adapter);
    const post = await makePost(user.id, video.id, acc.id, "INSTAGRAM", { scheduledAt: new Date(Date.now() - 10 * 3600_000) });
    await runPublishPass("w1", 1);
    expect(calls).toHaveLength(0);
    const p = await prisma.post.findUniqueOrThrow({ where: { id: post.id } });
    expect(p.status).toBe("PAUSED");
    expect(p.lastError).toMatch(/Missed its scheduled time/);
  });

  it("staggers overdue posts on one account instead of bursting them", async () => {
    const { user, acc } = await setup("INSTAGRAM", { defaultMinInterval: 120 });
    const { adapter, calls } = fakeAdapter("INSTAGRAM", [() => ({ status: "published", remoteId: `r${Math.random()}` })]);
    __setAdapterForTests("INSTAGRAM", adapter);
    const a = await makePost(user.id, (await makeVideo(user.id)).id, acc.id, "INSTAGRAM", { scheduledAt: new Date(Date.now() - 20 * 60_000) });
    const b = await makePost(user.id, (await makeVideo(user.id)).id, acc.id, "INSTAGRAM", { scheduledAt: new Date(Date.now() - 10 * 60_000) });
    await runPublishPass("w1", 1);
    await runPublishPass("w1", 1);
    expect(calls).toHaveLength(1);
    expect((await prisma.post.findUniqueOrThrow({ where: { id: a.id } })).status).toBe("PUBLISHED");
    const pb = await prisma.post.findUniqueOrThrow({ where: { id: b.id } });
    expect(pb.status).toBe("SCHEDULED");
    expect(pb.nextAttemptAt!.getTime()).toBeGreaterThan(Date.now() + 110 * 60_000);
  });

  it("blocks publishing the same file to the same account twice", async () => {
    const { user, acc } = await setup();
    const v1 = await makeVideo(user.id, { sha256: "same-bytes" });
    const v2 = await makeVideo(user.id, { sha256: "same-bytes" });
    await makePost(user.id, v1.id, acc.id, "INSTAGRAM", { status: "PUBLISHED", publishedAt: new Date(Date.now() - 48 * 3600_000), remoteId: "old" });
    const dup = await makePost(user.id, v2.id, acc.id, "INSTAGRAM");
    const { adapter, calls } = fakeAdapter("INSTAGRAM", [() => ({ status: "published", remoteId: "x" })]);
    __setAdapterForTests("INSTAGRAM", adapter);
    await runPublishPass("w1", 1);
    expect(calls).toHaveLength(0);
    const p = await prisma.post.findUniqueOrThrow({ where: { id: dup.id } });
    expect(p.status).toBe("FAILED");
    expect(p.lastError).toMatch(/already published/);
  });

  it("workspace pause stops publishing; resume restores future posts", async () => {
    const { user, acc, video } = await setup();
    const future = await makePost(user.id, video.id, acc.id, "INSTAGRAM", { scheduledAt: new Date(Date.now() + 3600_000) });
    await setWorkspacePaused(user.id, true);
    expect((await prisma.post.findUniqueOrThrow({ where: { id: future.id } })).status).toBe("PAUSED");
    const r = await setWorkspacePaused(user.id, false);
    expect(r.affected).toBe(1);
    expect((await prisma.post.findUniqueOrThrow({ where: { id: future.id } })).status).toBe("SCHEDULED");
  });

  it("processPost is a no-op for a post this worker did not claim", async () => {
    const { user, acc, video } = await setup();
    const post = await makePost(user.id, video.id, acc.id, "INSTAGRAM", { lockedBy: "other", lockedUntil: new Date(Date.now() + 60_000) });
    expect(await processPost(post.id, "me")).toBeNull();
  });
});
