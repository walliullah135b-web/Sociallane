import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { resetEnvCache } from "@/lib/env";
import { createLocalDriver } from "@/lib/storage/local";
import { parseModelJson } from "@/lib/ai/types";
import { ollamaProvider } from "@/lib/ai/ollama";
import { openAiCompatibleProvider } from "@/lib/ai/openai-compatible";
import { x } from "@/lib/platforms/x";
import { mockFetch } from "./fetch-mock";

let root: string;
const saved = { ...process.env };
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "sl-unit-store-"));
  process.env.LOCAL_STORAGE_DIR = root;
  process.env.LOCAL_UPLOAD_PART_MB = "5";
  resetEnvCache();
});
afterEach(async () => {
  process.env = { ...saved };
  resetEnvCache();
  vi.unstubAllGlobals();
  await rm(root, { recursive: true, force: true });
});

const MB = 1024 * 1024;

describe("local storage: chunked uploads", () => {
  it("uses a single request for files up to one part", async () => {
    const plan = await createLocalDriver().initUpload("u/a/v/1/x.mp4", 5 * MB, "video/mp4", "https://app/api/videos/1/upload");
    expect(plan.mode).toBe("single");
  });

  it("splits large files into parts, joins them in order and cleans up", async () => {
    const d = createLocalDriver();
    const size = 12 * MB + 123;
    const data = Buffer.alloc(size);
    for (let i = 0; i < size; i++) data[i] = (i * 31) % 251;
    const plan = await d.initUpload("u/a/v/1/x.mp4", size, "video/mp4", "https://app/api/videos/1/upload");
    if (plan.mode !== "multipart") throw new Error("expected multipart");
    expect(plan.partSize).toBe(5 * MB);
    expect(plan.parts.map((p) => p.partNumber)).toEqual([1, 2, 3]);
    expect(plan.parts[0].url).toContain(`uploadId=${plan.uploadId}&part=1`);

    // Upload out of order, and re-upload part 2 (a retry) — both must be harmless.
    const parts: { partNumber: number; etag: string }[] = [];
    for (const n of [3, 1, 2, 2]) {
      const slice = data.subarray((n - 1) * plan.partSize, Math.min(n * plan.partSize, size));
      const r = await d.writePart!(plan.uploadId, n, Readable.from([slice]));
      expect(r.size).toBe(slice.length);
      expect(r.etag).toMatch(/^".+"$/);
      if (!parts.some((p) => p.partNumber === n)) parts.push({ partNumber: n, etag: r.etag });
    }
    await d.completeUpload("u/a/v/1/x.mp4", plan.uploadId, parts);
    expect((await d.head("u/a/v/1/x.mp4"))?.size).toBe(size);
    expect((await readFile(d.localPath!("u/a/v/1/x.mp4"))).equals(data)).toBe(true);
    await expect(readFile(path.join(root, ".parts", plan.uploadId, "1"))).rejects.toThrow();
  });

  it("refuses to complete with a missing part", async () => {
    const d = createLocalDriver();
    const plan = await d.initUpload("k/a.mp4", 11 * MB, "video/mp4", "https://app/u");
    if (plan.mode !== "multipart") throw new Error("expected multipart");
    await d.writePart!(plan.uploadId, 1, Readable.from([Buffer.alloc(5 * MB)]));
    await d.writePart!(plan.uploadId, 3, Readable.from([Buffer.alloc(MB)]));
    await expect(d.completeUpload("k/a.mp4", plan.uploadId, [{ partNumber: 1, etag: "a" }, { partNumber: 3, etag: "c" }])).rejects.toThrow(/missing/);
    expect(await d.head("k/a.mp4")).toBeNull();
  });

  it("rejects path traversal in keys and upload ids", async () => {
    const d = createLocalDriver();
    await expect(d.put("../escape.mp4", Buffer.from("x"), "video/mp4")).rejects.toThrow();
    await expect(d.put(".parts/abc/1", Buffer.from("x"), "video/mp4")).rejects.toThrow();
    await expect(d.writePart!("../../etc", 1, Readable.from([Buffer.from("x")]))).rejects.toThrow(/upload id/);
  });

  it("abort removes parts and the partial file", async () => {
    const d = createLocalDriver();
    const plan = await d.initUpload("k/b.mp4", 11 * MB, "video/mp4", "https://app/u");
    if (plan.mode !== "multipart") throw new Error("expected multipart");
    await d.writePart!(plan.uploadId, 1, Readable.from([Buffer.alloc(10)]));
    await d.abortUpload("k/b.mp4", plan.uploadId);
    await expect(readFile(path.join(root, ".parts", plan.uploadId, "1"))).rejects.toThrow();
  });
});

describe("AI: lenient JSON parsing for small local models", () => {
  it("accepts fenced JSON with extra prose and fills optional fields", () => {
    const out = parseModelJson('Here you go:\n```json\n{"summary":"A dog runs on a beach","titles":["Dog on the beach"],"captions":"A sunny run","hashtags":["#dog"]}\n```');
    expect(out.titles).toEqual(["Dog on the beach"]);
    expect(out.captions).toEqual(["A sunny run"]);
    expect(out.description).toBe("");
  });
  it("throws on non-JSON answers", () => {
    expect(() => parseModelJson("I cannot see the video")).toThrow(/JSON/);
  });
});

async function frames() {
  const p = path.join(root, "f.jpg");
  await writeFile(p, Buffer.from([0xff, 0xd8, 0xff]));
  return [{ path: p, atSec: 1 }];
}
const input = async () => ({ filePath: "", framePaths: await frames(), mimeType: "video/mp4", filename: "a.mp4", durationSec: 10, width: 1080, height: 1920, avoid: [] });
const answer = { summary: "A cat", titles: ["Cat naps"], captions: ["Sleepy cat"], hashtags: ["#cat"], description: "A cat sleeps", platform: {} };

describe("AI: Ollama provider (free, local)", () => {
  it("sends frames as images with a JSON schema and parses the reply", async () => {
    process.env.OLLAMA_URL = "http://ollama:11434";
    resetEnvCache();
    const calls = mockFetch([["POST", /ollama:11434\/api\/chat$/, () => ({ json: { message: { content: JSON.stringify(answer) } } })]]);
    const out = await ollamaProvider().analyze(await input());
    expect(out.titles).toEqual(["Cat naps"]);
    const body = JSON.parse(String(calls[0].body));
    expect(body.model).toBe("gemma3:4b");
    expect(body.stream).toBe(false);
    expect(body.format.type).toBe("object");
    expect(body.messages[1].images).toHaveLength(1);
    expect(calls[0].headers.authorization).toBeUndefined();
  });
  it("explains a missing model", async () => {
    mockFetch([["POST", /\/api\/chat$/, () => ({ status: 404, json: { error: "model not found" } })]]);
    await expect(ollamaProvider().analyze(await input())).rejects.toThrow(/ollama pull gemma3:4b/);
  });
});

describe("AI: OpenAI-compatible provider (optional, own key)", () => {
  it("keeps the key server-side in the Authorization header and parses content", async () => {
    process.env.OPENAI_BASE_URL = "https://llm.example.com/v1";
    process.env.OPENAI_API_KEY = "sk-test";
    resetEnvCache();
    const calls = mockFetch([["POST", /llm\.example\.com\/v1\/chat\/completions$/, () => ({ json: { choices: [{ message: { content: JSON.stringify(answer) } }] } })]]);
    const out = await openAiCompatibleProvider().analyze(await input());
    expect(out.summary).toBe("A cat");
    expect(calls[0].headers.authorization).toBe("Bearer sk-test");
  });
  it("does not hide quota/billing refusals", async () => {
    process.env.OPENAI_BASE_URL = "https://llm.example.com/v1";
    resetEnvCache();
    mockFetch([["POST", /chat\/completions$/, () => ({ status: 429, json: { error: { message: "quota" } } })]]);
    await expect(openAiCompatibleProvider().analyze(await input())).rejects.toThrow(/quota, rate limit or billing/);
  });
});

describe("X stays off unless paid use is explicitly enabled", () => {
  it("is not configured with credentials alone", () => {
    process.env.X_CLIENT_ID = "id";
    process.env.X_CLIENT_SECRET = "secret";
    delete process.env.X_ENABLE_PAID_API;
    resetEnvCache();
    expect(x.isConfigured()).toBe(false);
    process.env.X_ENABLE_PAID_API = "true";
    resetEnvCache();
    expect(x.isConfigured()).toBe(true);
  });
});
