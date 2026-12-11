import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { fakeCtx, mockFetch } from "./fetch-mock";
import { resetEnvCache } from "@/lib/env";

beforeAll(() => {
  Object.assign(process.env, {
    GOOGLE_CLIENT_ID: "g", GOOGLE_CLIENT_SECRET: "gs", META_APP_ID: "m", META_APP_SECRET: "ms",
    INSTAGRAM_APP_ID: "i", INSTAGRAM_APP_SECRET: "is", TIKTOK_CLIENT_KEY: "t", TIKTOK_CLIENT_SECRET: "ts", X_CLIENT_ID: "x", X_CLIENT_SECRET: "xs", X_ENABLE_PAID_API: "true",
  });
  resetEnvCache();
});
afterEach(() => vi.unstubAllGlobals());

const MB = 1024 * 1024;

describe("YouTube adapter", async () => {
  const { youtube } = await import("@/lib/platforms/youtube");
  it("builds a PKCE, offline-access authorization URL", () => {
    const u = new URL(youtube.authorizeUrl({ state: "s", codeChallenge: "c", redirectUri: "https://app/cb" }));
    expect(u.searchParams.get("access_type")).toBe("offline");
    expect(u.searchParams.get("code_challenge_method")).toBe("S256");
    expect(u.searchParams.get("scope")).toContain("youtube.upload");
  });
  it("creates a resumable session, uploads in chunks, then waits for processing", async () => {
    const size = 40 * MB;
    let received = 0;
    const calls = mockFetch([
      ["POST", /upload\/youtube\/v3\/videos\?uploadType=resumable/, () => ({ status: 200, headers: { location: "https://upload.example/session1" } })],
      ["PUT", /session1/, (c) => {
        const range = c.headers["content-range"];
        if (range.startsWith("bytes */")) return { status: 308, headers: (received ? { range: `bytes=0-${received - 1}` } : {}) as Record<string, string> };
        const end = Number(range.split(" ")[1].split("-")[1].split("/")[0]);
        received = end + 1;
        return received === size ? { status: 200, json: { id: "vid123", status: { privacyStatus: "private" } } } : { status: 308, headers: { range: `bytes=0-${end}` } };
      }],
    ]);
    const { ctx, logs } = fakeCtx({ size, options: { privacy: "public", madeForKids: false } });
    const out = await youtube.publish(ctx);
    expect(out).toEqual({ status: "processing", remoteId: "vid123", checkAfterSec: 30 });
    const init = calls[0];
    const meta = JSON.parse(String(init.body));
    expect(meta.status).toMatchObject({ privacyStatus: "public", selfDeclaredMadeForKids: false });
    expect(meta.snippet.tags).toEqual(["beach", "sunset"]);
    expect(init.headers["x-upload-content-length"]).toBe(String(size));
    expect(calls.filter((c) => c.method === "PUT" && !c.headers["content-range"].includes("*"))).toHaveLength(2); // 32MB + 8MB
    expect(logs.join()).toMatch(/YouTube set the video to "private"/); // privacy downgrade is reported, not hidden
  });
  it("resumes an interrupted upload from the server's offset instead of restarting", async () => {
    const size = 40 * MB;
    const puts: string[] = [];
    mockFetch([
      ["PUT", /session9/, (c) => {
        puts.push(c.headers["content-range"]);
        if (c.headers["content-range"] === `bytes */${size}`) return { status: 308, headers: { range: `bytes=0-${32 * MB - 1}` } };
        return { status: 201, json: { id: "vid9", status: { privacyStatus: "public" } } };
      }],
    ]);
    const { ctx } = fakeCtx({ size, state: { ytUploadUrl: "https://upload.example/session9" }, options: { privacy: "public", madeForKids: false } });
    await youtube.publish(ctx);
    expect(puts).toEqual([`bytes */${size}`, `bytes ${32 * MB}-${size - 1}/${size}`]);
  });
  it("refuses to upload without a made-for-kids declaration", async () => {
    mockFetch([]);
    await expect(youtube.publish(fakeCtx({ options: { privacy: "public" } }).ctx)).rejects.toMatchObject({ kind: "PERMANENT" });
  });
  it("classifies quota errors as rate limits", async () => {
    mockFetch([["POST", /resumable/, () => ({ status: 403, json: { error: { message: "quota", errors: [{ reason: "quotaExceeded" }] } } })]]);
    await expect(youtube.publish(fakeCtx({ options: { privacy: "public", madeForKids: false } }).ctx)).rejects.toMatchObject({ kind: "RATE_LIMIT" });
  });
  it("only reports published after YouTube says processed", async () => {
    let state = "uploaded";
    mockFetch([["GET", /videos\?part=status/, () => ({ json: { items: [{ status: { uploadStatus: state } }] } })]]);
    const { ctx } = fakeCtx();
    expect((await youtube.checkStatus(ctx, "v1")).status).toBe("processing");
    state = "processed";
    expect(await youtube.checkStatus(ctx, "v1")).toMatchObject({ status: "published", url: "https://www.youtube.com/watch?v=v1" });
    state = "rejected";
    await expect(youtube.checkStatus(ctx, "v1")).rejects.toMatchObject({ kind: "PERMANENT" });
  });
});

describe("Facebook adapter", async () => {
  const { facebook } = await import("@/lib/platforms/facebook");
  it("posts to the Page with a signed file_url and waits for ready", async () => {
    const calls = mockFetch([
      ["POST", /graph-video\.facebook\.com\/v\d+\.\d+\/ext1\/videos/, () => ({ json: { id: "fbv1" } })],
      ["GET", /graph\.facebook\.com\/v\d+\.\d+\/fbv1\?fields=status/, () => ({ json: { status: { video_status: "ready", publishing_phase: { status: "complete" } }, permalink_url: "/page/videos/fbv1" } })],
    ]);
    const { ctx } = fakeCtx();
    const first = await facebook.publish(ctx);
    expect(first.status).toBe("processing");
    const body = new URLSearchParams(String(calls[0].body));
    expect(body.get("file_url")).toBe("https://storage.example/signed");
    expect(body.get("description")).toBe("Waves at sunset\n\n#beach #sunset");
    expect(await facebook.checkStatus(ctx, "fbv1")).toMatchObject({ status: "published", url: "https://www.facebook.com/page/videos/fbv1" });
  });
  it("never repeats the create call when its outcome is unknown", async () => {
    mockFetch([["POST", /videos/, () => ({ status: 502, json: { error: { message: "bad gateway", code: 2, is_transient: true } } })]]);
    const { ctx } = fakeCtx();
    await expect(facebook.publish(ctx)).rejects.toMatchObject({ kind: "UNKNOWN_OUTCOME" });
    await expect(facebook.publish(ctx)).rejects.toMatchObject({ kind: "UNKNOWN_OUTCOME" }); // second try refuses
  });
  it("treats error 190 as an auth problem", async () => {
    mockFetch([["POST", /videos/, () => ({ status: 400, json: { error: { code: 190, message: "Session expired" } } })]]);
    await expect(facebook.publish(fakeCtx().ctx)).rejects.toMatchObject({ kind: "AUTH" });
  });
});

describe("Instagram adapter", async () => {
  const { instagram } = await import("@/lib/platforms/instagram");
  it("checks quota, creates a REELS container, waits, publishes, fetches permalink", async () => {
    let containerStatus = "IN_PROGRESS";
    const calls = mockFetch([
      ["GET", /content_publishing_limit/, () => ({ json: { data: [{ quota_usage: 3, config: { quota_total: 100 } }] } })],
      ["POST", /\/me\/media$/, () => ({ json: { id: "c1" } })],
      ["GET", /\/c1\?fields=status_code/, () => ({ json: { status_code: containerStatus } })],
      ["POST", /media_publish/, () => ({ json: { id: "m1" } })],
      ["GET", /\/m1\?fields=permalink/, () => ({ json: { permalink: "https://instagram.com/reel/abc" } })],
    ]);
    const { ctx } = fakeCtx();
    expect((await instagram.publish(ctx)).status).toBe("processing");
    const create = new URLSearchParams(String(calls[1].body));
    expect(create.get("media_type")).toBe("REELS");
    expect(create.get("video_url")).toBe("https://storage.example/signed");
    expect((await instagram.checkStatus(ctx, null)).status).toBe("processing");
    containerStatus = "FINISHED";
    expect(await instagram.checkStatus(ctx, null)).toEqual({ status: "published", remoteId: "m1", url: "https://instagram.com/reel/abc" });
  });
  it("respects an exhausted publishing quota", async () => {
    mockFetch([["GET", /content_publishing_limit/, () => ({ json: { data: [{ quota_usage: 100, config: { quota_total: 100 } }] } })]]);
    await expect(instagram.publish(fakeCtx().ctx)).rejects.toMatchObject({ kind: "RATE_LIMIT" });
  });
  it("recovers from an unknown media_publish outcome by reading the container status", async () => {
    mockFetch([
      ["GET", /\/c1\?fields=status_code/, () => ({ json: { status_code: "PUBLISHED" } })],
      ["GET", /\/me\/media\?fields=id,caption/, () => ({ json: { data: [{ id: "m7", caption: "Waves at sunset\n\n#beach #sunset" }] } })],
      ["GET", /\/m7\?fields=permalink/, () => ({ json: { permalink: "https://instagram.com/reel/m7" } })],
    ]);
    const { ctx } = fakeCtx({ state: { igContainerId: "c1", finalCallStartedAt: "2026-01-01" } });
    expect(await instagram.checkStatus(ctx, null)).toMatchObject({ status: "published", remoteId: "m7" });
  });
});

describe("TikTok adapter", async () => {
  const { tiktok } = await import("@/lib/platforms/tiktok");
  const creator = { privacy_level_options: ["PUBLIC_TO_EVERYONE", "SELF_ONLY"], comment_disabled: false, duet_disabled: true, stitch_disabled: false, max_video_post_duration_sec: 600 };
  it("queries creator info, inits FILE_UPLOAD, uploads chunks with Content-Range, then polls status", async () => {
    const size = 150 * MB;
    let status = "PROCESSING_UPLOAD";
    const calls = mockFetch([
      ["POST", /creator_info\/query/, () => ({ json: { data: creator, error: { code: "ok" } } })],
      ["POST", /video\/init/, () => ({ json: { data: { publish_id: "pub1", upload_url: "https://upload.tiktok.example/u1" }, error: { code: "ok" } } })],
      ["PUT", /u1/, () => ({ status: 206 })],
      ["POST", /status\/fetch/, () => ({ json: { data: { status, publicaly_available_post_id: status === "PUBLISH_COMPLETE" ? [7001] : [] }, error: { code: "ok" } } })],
    ]);
    const { ctx } = fakeCtx({ size, options: { privacyLevel: "PUBLIC_TO_EVERYONE", musicConsent: true } });
    expect((await tiktok.publish(ctx)).status).toBe("processing");
    const init = JSON.parse(String(calls[1].body));
    expect(init.source_info).toEqual({ source: "FILE_UPLOAD", video_size: size, chunk_size: 10 * MB, total_chunk_count: 15 });
    expect(init.post_info.disable_duet).toBe(true); // creator setting wins
    const puts = calls.filter((c) => c.method === "PUT");
    expect(puts).toHaveLength(15);
    expect(puts[14].headers["content-range"]).toBe(`bytes ${140 * MB}-${size - 1}/${size}`);
    expect((await tiktok.checkStatus(ctx, null)).status).toBe("processing");
    status = "PUBLISH_COMPLETE";
    expect(await tiktok.checkStatus(ctx, null)).toMatchObject({ status: "published", url: "https://www.tiktok.com/@creator/video/7001" });
  });
  it("enforces TikTok's UX rules before uploading", async () => {
    mockFetch([["POST", /creator_info/, () => ({ json: { data: creator, error: { code: "ok" } } })]]);
    await expect(tiktok.publish(fakeCtx({ options: { musicConsent: true } }).ctx)).rejects.toThrow(/privacy level/);
    await expect(tiktok.publish(fakeCtx({ options: { privacyLevel: "FOLLOWER_OF_CREATOR", musicConsent: true } }).ctx)).rejects.toThrow(/not available/);
    await expect(tiktok.publish(fakeCtx({ options: { privacyLevel: "SELF_ONLY" } }).ctx)).rejects.toThrow(/Music Usage/);
  });
  it("maps TikTok spam-risk and unaudited-client errors", async () => {
    mockFetch([
      ["POST", /creator_info/, () => ({ json: { data: creator, error: { code: "ok" } } })],
      ["POST", /video\/init/, () => ({ status: 403, json: { error: { code: "unaudited_client_can_only_post_to_private_accounts", message: "x" } } })],
    ]);
    await expect(tiktok.publish(fakeCtx({ options: { privacyLevel: "PUBLIC_TO_EVERYONE", musicConsent: true } }).ctx)).rejects.toMatchObject({ kind: "PERMANENT", code: "unaudited_client_can_only_post_to_private_accounts" });
  });
});

describe("X adapter", async () => {
  const { x } = await import("@/lib/platforms/x");
  it("initializes, appends 4MB segments, finalizes, waits for processing and creates the post", async () => {
    const size = 9 * MB;
    let state = "in_progress";
    const calls = mockFetch([
      ["POST", /media\/upload\/initialize/, () => ({ json: { data: { id: "777" } } })],
      ["POST", /media\/upload\/777\/append/, () => ({ status: 204 })],
      ["POST", /media\/upload\/777\/finalize/, () => ({ json: { data: { id: "777", processing_info: { state: "pending", check_after_secs: 2 } } } })],
      ["GET", /media\/upload\?command=STATUS/, () => ({ json: { data: { processing_info: { state } } } })],
      ["POST", /\/2\/tweets$/, () => ({ status: 201, json: { data: { id: "190" } } })],
    ]);
    const { ctx } = fakeCtx({ size });
    expect((await x.publish(ctx)).status).toBe("processing");
    expect(JSON.parse(String(calls[0].body))).toEqual({ media_type: "video/mp4", total_bytes: size, media_category: "tweet_video" });
    expect(calls.filter((c) => c.url.includes("/append"))).toHaveLength(3);
    expect((await x.checkStatus(ctx, null)).status).toBe("processing");
    state = "succeeded";
    expect(await x.checkStatus(ctx, null)).toEqual({ status: "published", remoteId: "190", url: "https://x.com/creator/status/190" });
    const tweet = calls.find((c) => c.url.endsWith("/2/tweets"))!;
    expect(JSON.parse(String(tweet.body))).toEqual({ text: "Waves at sunset\n\n#beach #sunset", media: { media_ids: ["777"] } });
  });
  it("never creates a post twice when the first attempt's result is unknown", async () => {
    mockFetch([
      ["GET", /command=STATUS/, () => ({ json: { data: { processing_info: { state: "succeeded" } } } })],
      ["POST", /\/2\/tweets$/, () => ({ status: 503, json: { title: "Service Unavailable" } })],
    ]);
    const { ctx } = fakeCtx({ state: { xMediaId: "777", xMediaFinalized: true } });
    await expect(x.checkStatus(ctx, null)).rejects.toMatchObject({ kind: "UNKNOWN_OUTCOME" });
    await expect(x.checkStatus(ctx, null)).rejects.toMatchObject({ kind: "UNKNOWN_OUTCOME" });
  });
  it("explains depleted credits", async () => {
    mockFetch([["POST", /initialize/, () => ({ status: 402, json: { title: "CreditsDepleted", detail: "Your account has no credits" } })]]);
    await expect(x.publish(fakeCtx().ctx)).rejects.toThrow(/API credits/);
  });
  it("uses Basic auth with PKCE for the token exchange", async () => {
    const calls = mockFetch([
      ["POST", /oauth2\/token/, () => ({ json: { access_token: "a", refresh_token: "r", expires_in: 7200, scope: "tweet.write offline.access" } })],
      ["GET", /users\/me/, () => ({ json: { data: { id: "u1", name: "N", username: "n" } } })],
    ]);
    const ids = await x.exchangeCode({ code: "c", codeVerifier: "v", redirectUri: "https://app/cb" });
    expect(calls[0].headers.authorization).toBe(`Basic ${Buffer.from("x:xs").toString("base64")}`);
    expect(new URLSearchParams(String(calls[0].body)).get("code_verifier")).toBe("v");
    expect(ids[0]).toMatchObject({ externalId: "u1", username: "n" });
  });
});
