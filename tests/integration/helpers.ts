import { execFileSync, execSync } from "node:child_process";
import { mkdirSync, existsSync } from "node:fs";
import { dirname } from "node:path";
import type { Platform } from "@prisma/client";
import { prisma } from "@/lib/db";
import { encryptSecret } from "@/lib/crypto";
import { storage } from "@/lib/storage";
import type { PlatformAdapter, PublishContext, PublishOutcome } from "@/lib/platforms/types";

let migrated = false;
export function migrateTestDb() {
  if (migrated) return;
  execSync("npx prisma migrate deploy", { env: { ...process.env }, stdio: "pipe" });
  migrated = true;
}

export async function resetDb() {
  const tables = await prisma.$queryRaw<{ tablename: string }[]>`SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename <> '_prisma_migrations'`;
  await prisma.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(", ")} CASCADE`);
}

let n = 0;
export async function makeUser(over: Partial<{ timezone: string; approvalMode: "MANUAL" | "BATCH"; defaultMinInterval: number; defaultDailyLimit: number }> = {}) {
  n++;
  return prisma.user.create({
    data: { email: `u${n}-${Date.now()}@test.dev`, name: `User ${n}`, passwordHash: "x", emailVerifiedAt: new Date(), ...over },
  });
}

export async function makeAccount(userId: string, platform: Platform = "INSTAGRAM", over: Record<string, unknown> = {}) {
  n++;
  return prisma.socialAccount.create({
    data: {
      userId,
      platform,
      externalId: `ext-${n}`,
      displayName: `${platform} account ${n}`,
      username: `acct${n}`,
      accessTokenEnc: encryptSecret(`access-${n}`),
      refreshTokenEnc: encryptSecret(`refresh-${n}`),
      tokenExpiresAt: new Date(Date.now() + 3600_000),
      scopes: [],
      ...over,
    },
  });
}

export async function makeVideo(userId: string, over: Record<string, unknown> = {}) {
  n++;
  const video = await prisma.video.create({
    data: {
      userId,
      title: `Video ${n}`,
      originalFilename: `clip${n}.mp4`,
      storageKey: `u/${userId}/v/test${n}.mp4`,
      mimeType: "video/mp4",
      sizeBytes: BigInt(2_000_000),
      durationSec: 20,
      width: 1080,
      height: 1920,
      fps: 30,
      status: "READY",
      sha256: `hash-${n}`,
      ...over,
    },
  });
  // The publishing engine checks that the file exists before publishing.
  if (video.storageKey) await storage().put(video.storageKey, Buffer.from("test video bytes"), "video/mp4");
  return video;
}

export async function makePost(userId: string, videoId: string, accountId: string, platform: Platform, over: Record<string, unknown> = {}) {
  return prisma.post.create({
    data: {
      userId,
      videoId,
      socialAccountId: accountId,
      platform,
      caption: "A calm walk through the park",
      hashtags: ["#park"],
      scheduledAt: new Date(Date.now() - 1000),
      status: "SCHEDULED",
      approvedAt: new Date(),
      ...over,
    },
  });
}

/** Scriptable fake adapter: each publish/checkStatus call consumes the next scripted step. */
export function fakeAdapter(platform: Platform, steps: Array<(ctx: PublishContext) => Promise<PublishOutcome> | PublishOutcome>) {
  const calls: { kind: "publish" | "status"; state: Record<string, unknown> }[] = [];
  let i = 0;
  const next = (ctx: PublishContext) => {
    const step = steps[Math.min(i++, steps.length - 1)];
    return step(ctx);
  };
  const adapter: PlatformAdapter = {
    platform,
    label: `Fake ${platform}`,
    isConfigured: () => true,
    requirements: [],
    scopes: () => [],
    usesPkce: false,
    authorizeUrl: () => "https://example.com",
    exchangeCode: async () => [],
    publish: async (ctx) => {
      calls.push({ kind: "publish", state: { ...ctx.state } });
      return next(ctx);
    },
    checkStatus: async (ctx) => {
      calls.push({ kind: "status", state: { ...ctx.state } });
      return next(ctx);
    },
  };
  return { adapter, calls };
}

export function makeTestVideoFile(path: string, opts: { seconds?: number; w?: number; h?: number } = {}) {
  if (existsSync(path)) return path;
  mkdirSync(dirname(path), { recursive: true });
  execFileSync("ffmpeg", [
    "-y", "-v", "error", "-f", "lavfi", "-i", `testsrc=size=${opts.w ?? 360}x${opts.h ?? 640}:rate=30`, "-f", "lavfi", "-i", "sine=frequency=440",
    "-t", String(opts.seconds ?? 4), "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", path,
  ]);
  return path;
}
