import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DateTime } from "luxon";
import { prisma } from "@/lib/db";
import { approvePosts, bulkSchedule, cancelPost, createPosts, getOwnedPost, updatePost } from "@/lib/services/posts";
import { getOwnedVideo } from "@/lib/services/videos";
import { getFreshAccessToken } from "@/lib/services/accounts";
import { __resetAdapters, __setAdapterForTests } from "@/lib/platforms";
import { decryptSecret } from "@/lib/crypto";
import { fakeAdapter, makeAccount, makePost, makeUser, makeVideo, migrateTestDb, resetDb } from "./helpers";

beforeAll(() => migrateTestDb());
beforeEach(() => resetDb());
afterEach(() => __resetAdapters());

const tomorrow = (tz: string, plusDays = 1) => DateTime.now().setZone(tz).plus({ days: plusDays }).toISODate()!;
const target = (accountId: string, date: string, time = "18:00", over = {}) => ({ accountId, date, time, title: "", caption: "Sunset over the harbour", description: "", hashtags: ["#sunset"], options: {}, ...over });

describe("scheduling & approval", () => {
  it("stores the schedule in UTC computed from the user's timezone (default Asia/Karachi)", async () => {
    const user = await makeUser();
    expect(user.timezone).toBe("Asia/Karachi");
    const acc = await makeAccount(user.id, "INSTAGRAM");
    const video = await makeVideo(user.id);
    const date = tomorrow("Asia/Karachi");
    const r = await createPosts(user.id, { videoId: video.id, targets: [target(acc.id, date, "18:00")], aiGenerated: true, mode: "submit", dryRun: false });
    expect(r.blocked).toBe(false);
    expect(r.created[0].scheduledAt.toISOString()).toBe(`${date}T13:00:00.000Z`);
    expect(r.created[0].status).toBe("AWAITING_APPROVAL"); // AI content never bypasses approval
    expect(r.created[0].approvedAt).toBeNull();
  });

  it("works for users in other timezones", async () => {
    const user = await makeUser({ timezone: "America/New_York" });
    const acc = await makeAccount(user.id, "INSTAGRAM");
    const video = await makeVideo(user.id);
    const date = tomorrow("America/New_York", 3);
    const r = await createPosts(user.id, { videoId: video.id, targets: [target(acc.id, date, "09:30")], aiGenerated: false, mode: "approve", dryRun: false });
    const expected = DateTime.fromISO(`${date}T09:30`, { zone: "America/New_York" }).toUTC().toISO();
    expect(r.created[0].scheduledAt.toISOString()).toBe(expected);
    expect(r.created[0].status).toBe("SCHEDULED");
  });

  it("blocks invalid content and missing platform options", async () => {
    const user = await makeUser();
    const yt = await makeAccount(user.id, "YOUTUBE");
    const tt = await makeAccount(user.id, "TIKTOK");
    const video = await makeVideo(user.id);
    const r = await createPosts(user.id, { videoId: video.id, targets: [target(yt.id, tomorrow("Asia/Karachi")), target(tt.id, tomorrow("Asia/Karachi"))], aiGenerated: false, mode: "submit", dryRun: false });
    expect(r.blocked).toBe(true);
    expect(r.created).toHaveLength(0);
    expect(r.verdicts[0].errors.join()).toMatch(/requires a title/);
    expect(r.verdicts[0].errors.join()).toMatch(/made for kids/);
    expect(r.verdicts[1].errors.join()).toMatch(/Music Usage/);
  });

  it("prevents scheduling the same video twice to one account (service + database index)", async () => {
    const user = await makeUser();
    const acc = await makeAccount(user.id, "INSTAGRAM");
    const video = await makeVideo(user.id);
    await createPosts(user.id, { videoId: video.id, targets: [target(acc.id, tomorrow("Asia/Karachi", 2))], aiGenerated: false, mode: "approve", dryRun: false });
    const again = await createPosts(user.id, { videoId: video.id, targets: [target(acc.id, tomorrow("Asia/Karachi", 5))], aiGenerated: false, mode: "approve", dryRun: false });
    expect(again.blocked).toBe(true);
    expect(again.verdicts[0].errors.join()).toMatch(/already scheduled/);
    // Even bypassing the service, the partial unique index refuses a second live post:
    await expect(makePost(user.id, video.id, acc.id, "INSTAGRAM", { scheduledAt: new Date(Date.now() + 9e8) })).rejects.toThrow();
  });

  it("detects conflicts and enforces frequency limits", async () => {
    const user = await makeUser({ defaultDailyLimit: 1 });
    const acc = await makeAccount(user.id, "INSTAGRAM");
    const v1 = await makeVideo(user.id);
    const v2 = await makeVideo(user.id);
    const d = tomorrow("Asia/Karachi", 2);
    await createPosts(user.id, { videoId: v1.id, targets: [target(acc.id, d, "10:00")], aiGenerated: false, mode: "approve", dryRun: false });
    const r = await createPosts(user.id, { videoId: v2.id, targets: [target(acc.id, d, "10:30")], aiGenerated: false, mode: "approve", dryRun: false });
    expect(r.blocked).toBe(true);
    expect(r.verdicts[0].errors.join()).toMatch(/Conflicts with 1 other post/);
    expect(r.verdicts[0].errors.join()).toMatch(/Daily limit/);
  });

  it("plans a whole month with bulk scheduling (one video per day) and needs approval", async () => {
    const user = await makeUser({ defaultDailyLimit: 2, approvalMode: "MANUAL" });
    const acc = await makeAccount(user.id, "INSTAGRAM");
    const videos = [];
    for (let i = 0; i < 30; i++) videos.push(await makeVideo(user.id, { preferredCaption: `Clip number ${i} from the trip`, preferredHashtags: ["#travel"] }));
    const input = { videoIds: videos.map((v) => v.id), accounts: [{ accountId: acc.id, time: "19:00", options: {} }], startDate: tomorrow("Asia/Karachi"), everyNDays: 1, skipWeekdays: [], mode: "submit" as const, dryRun: true };
    const preview = await bulkSchedule(user.id, input);
    expect(preview.preview).toHaveLength(30);
    expect(preview.verdicts.flatMap((v) => v.errors)).toEqual([]);
    await expect(bulkSchedule(user.id, { ...input, mode: "approve", dryRun: false })).rejects.toThrow(/Batch approval mode/);
    const done = await bulkSchedule(user.id, { ...input, dryRun: false });
    expect(done.created).toBe(30);
    const posts = await prisma.post.findMany({ where: { userId: user.id }, orderBy: { scheduledAt: "asc" } });
    const days = posts.map((p) => DateTime.fromJSDate(p.scheduledAt).setZone("Asia/Karachi").toFormat("yyyy-LL-dd HH:mm"));
    expect(new Set(days.map((d) => d.slice(0, 10))).size).toBe(30);
    expect(days.every((d) => d.endsWith("19:00"))).toBe(true);
    // Manual mode: batch approval refused; individual approval works.
    await expect(approvePosts(user.id, posts.slice(0, 2).map((p) => p.id))).rejects.toThrow(/Batch approval is off/);
    expect((await approvePosts(user.id, [posts[0].id])).approved).toBe(1);
    // Batch mode: approve the rest at once.
    await prisma.user.update({ where: { id: user.id }, data: { approvalMode: "BATCH" } });
    expect((await approvePosts(user.id, posts.slice(1).map((p) => p.id))).approved).toBe(29);
  });

  it("editing approved content requires re-approval; rescheduling alone does not", async () => {
    const user = await makeUser();
    const acc = await makeAccount(user.id, "INSTAGRAM");
    const video = await makeVideo(user.id);
    const { created } = await createPosts(user.id, { videoId: video.id, targets: [target(acc.id, tomorrow("Asia/Karachi", 2))], aiGenerated: false, mode: "approve", dryRun: false });
    const id = created[0].id;
    await updatePost(user.id, id, { time: "21:15" });
    let p = await getOwnedPost(user.id, id);
    expect(p.status).toBe("SCHEDULED");
    expect(DateTime.fromJSDate(p.scheduledAt).setZone("Asia/Karachi").toFormat("HH:mm")).toBe("21:15");
    await updatePost(user.id, id, { caption: "A different caption" });
    p = await getOwnedPost(user.id, id);
    expect(p.status).toBe("AWAITING_APPROVAL");
    expect(p.approvedAt).toBeNull();
  });

  it("cannot cancel or edit a post that a worker is publishing", async () => {
    const user = await makeUser();
    const acc = await makeAccount(user.id, "INSTAGRAM");
    const video = await makeVideo(user.id);
    const post = await makePost(user.id, video.id, acc.id, "INSTAGRAM", { status: "PUBLISHING", lockedBy: "w", lockedUntil: new Date(Date.now() + 60_000) });
    await expect(cancelPost(user.id, post.id)).rejects.toThrow(/being published/);
    await expect(updatePost(user.id, post.id, { caption: "x" })).rejects.toThrow(/can't be edited/);
  });
});

describe("user data isolation", () => {
  it("one user can never read or modify another user's data", async () => {
    const alice = await makeUser();
    const bob = await makeUser();
    const acc = await makeAccount(alice.id, "INSTAGRAM");
    const video = await makeVideo(alice.id);
    const post = await makePost(alice.id, video.id, acc.id, "INSTAGRAM", { scheduledAt: new Date(Date.now() + 86400_000) });
    await expect(getOwnedVideo(bob.id, video.id)).rejects.toThrow(/not found/i);
    await expect(getOwnedPost(bob.id, post.id)).rejects.toThrow(/not found/i);
    await expect(updatePost(bob.id, post.id, { caption: "hijack" })).rejects.toThrow(/not found/i);
    await expect(cancelPost(bob.id, post.id)).rejects.toThrow(/not found/i);
    await expect(approvePosts(bob.id, [post.id])).rejects.toThrow(/not found/i);
    // Bob can't schedule Alice's video, nor schedule onto Alice's account.
    await expect(createPosts(bob.id, { videoId: video.id, targets: [target(acc.id, tomorrow("Asia/Karachi"))], aiGenerated: false, mode: "approve", dryRun: false })).rejects.toThrow(/not found/i);
    const bobVideo = await makeVideo(bob.id);
    const r = await createPosts(bob.id, { videoId: bobVideo.id, targets: [target(acc.id, tomorrow("Asia/Karachi"))], aiGenerated: false, mode: "approve", dryRun: false });
    expect(r.blocked).toBe(true);
    expect(r.verdicts[0].errors).toContain("Account not found");
    expect((await prisma.post.findUniqueOrThrow({ where: { id: post.id } })).caption).not.toBe("hijack");
  });
});

describe("token refresh", () => {
  it("refreshes expiring tokens once under concurrency and stores rotated tokens encrypted", async () => {
    const user = await makeUser();
    const acc = await makeAccount(user.id, "X", { tokenExpiresAt: new Date(Date.now() - 1000) });
    let refreshes = 0;
    const { adapter } = fakeAdapter("X", []);
    adapter.refresh = async () => {
      refreshes++;
      await new Promise((r) => setTimeout(r, 50));
      return { accessToken: `new-access-${refreshes}`, refreshToken: `new-refresh-${refreshes}`, expiresAt: new Date(Date.now() + 7200_000), scopes: ["tweet.write"] };
    };
    __setAdapterForTests("X", adapter);
    const results = await Promise.all([getFreshAccessToken(acc.id), getFreshAccessToken(acc.id), getFreshAccessToken(acc.id)]);
    expect(refreshes).toBe(1);
    expect(new Set(results.map((r) => r.token))).toEqual(new Set(["new-access-1"]));
    const stored = await prisma.socialAccount.findUniqueOrThrow({ where: { id: acc.id } });
    expect(stored.accessTokenEnc).not.toContain("new-access");
    expect(decryptSecret(stored.refreshTokenEnc!)).toBe("new-refresh-1");
  });
});
