import { describe, expect, it } from "vitest";
import { backoffMs, toPublishError } from "@/lib/publishing/errors";
import { classifyHttp } from "@/lib/platforms/http";
import { metaClassify } from "@/lib/platforms/meta";
import { tiktokChunkPlan } from "@/lib/platforms/tiktok";
import { normalizeOutput } from "@/lib/ai/types";

describe("retry backoff", () => {
  it("grows exponentially, is jittered, and is capped", () => {
    expect(backoffMs(1, 60_000, 3_600_000, () => 1)).toBe(60_000);
    expect(backoffMs(2, 60_000, 3_600_000, () => 1)).toBe(120_000);
    expect(backoffMs(3, 60_000, 3_600_000, () => 0)).toBe(120_000);
    expect(backoffMs(20, 60_000, 3_600_000, () => 1)).toBe(3_600_000);
  });
});

describe("error classification", () => {
  const h = new Headers({ "retry-after": "120" });
  it("maps HTTP statuses", () => {
    expect(classifyHttp("T", 401, {}, new Headers()).kind).toBe("AUTH");
    const rl = classifyHttp("T", 429, {}, h);
    expect(rl.kind).toBe("RATE_LIMIT");
    expect(rl.retryAfterSec).toBe(120);
    expect(classifyHttp("T", 503, {}, new Headers()).kind).toBe("TRANSIENT");
    expect(classifyHttp("T", 400, { error: { message: "bad" } }, new Headers()).kind).toBe("PERMANENT");
  });
  it("maps Meta error codes", () => {
    const c = metaClassify("FB");
    expect(c(400, { error: { code: 190, message: "expired" } }, new Headers())!.kind).toBe("AUTH");
    expect(c(400, { error: { code: 4 } }, new Headers())!.kind).toBe("RATE_LIMIT");
    expect(c(500, { error: { code: 2, is_transient: true } }, new Headers())!.kind).toBe("TRANSIENT");
    expect(c(403, { error: { code: 200, message: "perm" } }, new Headers())!.message).toMatch(/App Review/);
  });
  it("treats network failures as transient", () => {
    expect(toPublishError(Object.assign(new Error("socket"), { code: "ECONNRESET" })).kind).toBe("TRANSIENT");
    expect(toPublishError(new TypeError("fetch failed")).kind).toBe("TRANSIENT");
    expect(toPublishError(new Error("boom")).kind).toBe("PERMANENT");
  });
});

describe("TikTok chunk plan", () => {
  const MB = 1024 * 1024;
  it("uses a single chunk up to 64MB", () => expect(tiktokChunkPlan(30 * MB)).toEqual({ chunkSize: 30 * MB, count: 1 }));
  it("splits large files with the remainder in the last chunk", () => {
    const size = 205 * MB + 123;
    const { chunkSize, count } = tiktokChunkPlan(size);
    expect(chunkSize).toBe(10 * MB);
    expect(count).toBe(20);
    const last = size - (count - 1) * chunkSize;
    expect(last).toBeGreaterThanOrEqual(5 * MB);
    expect(last).toBeLessThanOrEqual(128 * MB);
  });
});

describe("AI output normalisation", () => {
  it("dedupes, strips spam tags, enforces counts, removes hashtags from captions", () => {
    const out = normalizeOutput({
      summary: " A dog runs on a beach ",
      titles: ["Dog at the beach", "dog at the beach", "B", "C", "D", "E", "F"],
      captions: ["Sunny day #dog", "Two", "Three", "Four"],
      hashtags: ["#dog", "beach", "#fyp", "#Viral", "#dog", "bad tag!"],
      description: "desc",
    });
    expect(out.titles).toEqual(["Dog at the beach", "B", "C", "D", "E"]);
    expect(out.captions[0]).toBe("Sunny day");
    expect(out.captions).toHaveLength(3);
    expect(out.hashtags).toEqual(["#dog", "#beach"]);
    expect(out.summary).toBe("A dog runs on a beach");
  });
});
