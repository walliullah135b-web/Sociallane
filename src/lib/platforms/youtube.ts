import { env } from "../env";
import { composeBody } from "../safety/content";
import { authError, permanent, rateLimited, transient } from "../publishing/errors";
import { expiresIn, form, platformFetch, type Classifier } from "./http";
import type { PlatformAdapter, PublishContext, PublishOutcome } from "./types";

/**
 * YouTube Data API v3 — official OAuth 2.0 + resumable uploads.
 * Docs: https://developers.google.com/youtube/v3/docs/videos/insert
 *       https://developers.google.com/youtube/v3/guides/using_resumable_upload_protocol
 */
const API = "https://www.googleapis.com/youtube/v3";
const UPLOAD = "https://www.googleapis.com/upload/youtube/v3";
const CHUNK = 32 * 1024 * 1024; // must be a multiple of 256 KiB

const classify: Classifier = (status, data) => {
  const reason: string | undefined = data?.error?.errors?.[0]?.reason ?? data?.error?.status;
  const msg = `YouTube: ${data?.error?.message ?? `HTTP ${status}`}`;
  if (status === 401) return authError(msg, reason);
  if (reason === "quotaExceeded" || reason === "dailyLimitExceeded" || reason === "rateLimitExceeded" || reason === "userRateLimitExceeded")
    return rateLimited(`${msg} (API quota resets at midnight Pacific Time)`, reason === "quotaExceeded" ? 6 * 3600 : 900, reason);
  if (reason === "uploadLimitExceeded") return rateLimited(`${msg} (channel upload limit reached)`, 12 * 3600, reason);
  if (reason === "youtubeSignupRequired") return permanent("This Google account has no YouTube channel", reason);
  if (status === 403 && (reason === "insufficientPermissions" || reason === "forbidden")) return authError(msg, reason);
  return null;
};

function creds() {
  const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET } = env();
  if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET) throw permanent("YouTube integration is not configured");
  return { id: GOOGLE_CLIENT_ID, secret: GOOGLE_CLIENT_SECRET };
}

const auth = (token: string) => ({ authorization: `Bearer ${token}` });

export const youtube: PlatformAdapter = {
  platform: "YOUTUBE",
  label: "YouTube",
  usesPkce: true,
  requirements: [
    "Google Cloud project with the YouTube Data API v3 enabled and an OAuth consent screen.",
    "The youtube.upload scope is sensitive: Google must verify the OAuth app before people outside your test-user list can connect.",
    "Uploads from API projects that have not passed YouTube's API compliance audit may be locked to private. SocialLane reports the actual privacy YouTube applied.",
    "Default quota: about 100 uploads per day per Google Cloud project, shared by all users of this installation.",
    "Videos longer than 15 minutes need a phone-verified channel; custom thumbnails need a verified channel.",
  ],
  isConfigured: () => Boolean(env().GOOGLE_CLIENT_ID && env().GOOGLE_CLIENT_SECRET),
  scopes: () => ["https://www.googleapis.com/auth/youtube.upload", "https://www.googleapis.com/auth/youtube.readonly"],

  authorizeUrl({ state, codeChallenge, redirectUri }) {
    const u = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    u.search = form({
      client_id: creds().id,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: this.scopes().join(" "),
      access_type: "offline",
      prompt: "consent",
      include_granted_scopes: "true",
      state,
      code_challenge: codeChallenge,
      code_challenge_method: "S256",
    }).toString();
    return u.toString();
  },

  async exchangeCode({ code, codeVerifier, redirectUri }) {
    const c = creds();
    const tok = await platformFetch("https://oauth2.googleapis.com/token", {
      label: "Google token exchange",
      method: "POST",
      body: form({ code, client_id: c.id, client_secret: c.secret, redirect_uri: redirectUri, grant_type: "authorization_code", code_verifier: codeVerifier }),
    });
    const t = tok.data;
    const granted: string[] = String(t.scope ?? "").split(" ").filter(Boolean);
    if (!granted.includes("https://www.googleapis.com/auth/youtube.upload"))
      throw permanent("The YouTube upload permission was not granted. Please reconnect and allow uploading.");
    const ch = await platformFetch(`${API}/channels?part=snippet&mine=true`, { label: "YouTube channels", headers: auth(t.access_token), classify });
    const items: any[] = ch.data.items ?? [];
    if (!items.length) throw permanent("This Google account has no YouTube channel. Create a channel first.");
    return items.map((item) => ({
      externalId: item.id,
      displayName: item.snippet?.title ?? "YouTube channel",
      username: item.snippet?.customUrl ?? null,
      avatarUrl: item.snippet?.thumbnails?.default?.url ?? null,
      tokens: { accessToken: t.access_token, refreshToken: t.refresh_token ?? null, expiresAt: expiresIn(t.expires_in), scopes: granted },
    }));
  },

  async refresh({ refreshToken }) {
    if (!refreshToken) throw authError("No refresh token stored; reconnect YouTube");
    const c = creds();
    const r = await platformFetch("https://oauth2.googleapis.com/token", {
      label: "Google token refresh",
      method: "POST",
      body: form({ client_id: c.id, client_secret: c.secret, refresh_token: refreshToken, grant_type: "refresh_token" }),
      classify: (status, data) => (data?.error === "invalid_grant" ? authError("Google access was revoked or expired; reconnect YouTube", "invalid_grant") : null),
    });
    return {
      accessToken: r.data.access_token,
      refreshToken: r.data.refresh_token ?? refreshToken, // Google usually keeps the same refresh token
      expiresAt: expiresIn(r.data.expires_in),
      scopes: String(r.data.scope ?? "").split(" ").filter(Boolean),
    };
  },

  async revoke({ refreshToken, accessToken }) {
    await platformFetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(refreshToken ?? accessToken)}`, {
      label: "Google revoke",
      method: "POST",
      okStatuses: [200, 400], // 400 = already invalid
    });
  },

  async healthCheck({ accessToken }) {
    await platformFetch(`${API}/channels?part=id&mine=true`, { label: "YouTube health check", headers: auth(accessToken), classify });
  },

  async publish(ctx): Promise<PublishOutcome> {
    const { post, video } = ctx;
    const o = post.options;
    const total = video.sizeBytes;
    let uploadUrl = ctx.state.ytUploadUrl as string | undefined;

    if (!uploadUrl) {
      if (typeof o.madeForKids !== "boolean") throw permanent("YouTube requires you to declare whether the video is made for kids");
      const metadata = {
        snippet: {
          title: post.title,
          description: composeBody("YOUTUBE", { description: post.description || post.caption, hashtags: post.hashtags.slice(0, 3) }),
          tags: [...new Set([...post.hashtags.map((h) => h.replace(/^#/, "")), ...((o.tags as string[]) ?? [])])].slice(0, 30),
          categoryId: String(o.categoryId ?? "22"),
        },
        status: {
          privacyStatus: (o.privacy as string) ?? "private",
          selfDeclaredMadeForKids: o.madeForKids,
          containsSyntheticMedia: Boolean(o.containsSyntheticMedia),
          embeddable: true,
        },
      };
      const init = await platformFetch(`${UPLOAD}/videos?uploadType=resumable&part=snippet,status&notifySubscribers=${o.notifySubscribers === false ? "false" : "true"}`, {
        label: "YouTube upload init",
        method: "POST",
        headers: {
          ...auth(ctx.account.accessToken),
          "content-type": "application/json; charset=UTF-8",
          "x-upload-content-length": String(total),
          "x-upload-content-type": video.mimeType,
        },
        body: JSON.stringify(metadata),
        classify,
      });
      uploadUrl = init.headers.get("location") ?? undefined;
      if (!uploadUrl) throw transient("YouTube did not return an upload session");
      await ctx.saveState({ ytUploadUrl: uploadUrl, ytUploadStartedAt: new Date().toISOString() });
      await ctx.log("upload_started", "YouTube resumable upload session created");
    }

    // Ask YouTube how much it already has (handles resume after a crash or network failure).
    let offset = await queryOffset(uploadUrl, total);
    if (typeof offset === "object") return finishUpload(ctx, offset);

    while (offset < total) {
      const end = Math.min(offset + CHUNK, total) - 1;
      const chunk = await ctx.readRange(offset, end);
      let res: Response;
      try {
        res = await fetch(uploadUrl, {
          method: "PUT",
          headers: { "content-length": String(chunk.length), "content-range": `bytes ${offset}-${end}/${total}` },
          body: new Uint8Array(chunk),
          signal: AbortSignal.timeout(10 * 60_000),
        });
      } catch (err) {
        throw transient(`YouTube upload interrupted at ${offset} bytes: ${(err as Error).message}`, "network");
      }
      if (res.status === 308) {
        const range = res.headers.get("range");
        offset = range ? Number(range.split("-")[1]) + 1 : 0;
        await ctx.saveState({ ytUploadedBytes: offset });
        continue;
      }
      const data = await res.json().catch(() => null);
      if (res.status === 200 || res.status === 201) return finishUpload(ctx, data);
      if (res.status === 404 || res.status === 410) {
        await ctx.saveState({ ytUploadUrl: null });
        throw transient("YouTube upload session expired; a new upload will be started", "session_expired");
      }
      throw classify(res.status, data, res.headers) ?? (res.status >= 500 ? transient(`YouTube upload HTTP ${res.status}`) : permanent(`YouTube upload failed: HTTP ${res.status}`));
    }
    // All bytes sent but no final response: ask again.
    const final = await queryOffset(uploadUrl, total);
    if (typeof final === "object") return finishUpload(ctx, final);
    throw transient("YouTube upload incomplete; will resume");
  },

  async checkStatus(ctx, remoteId) {
    if (!remoteId) return this.publish(ctx);
    const r = await platformFetch(`${API}/videos?part=status,processingDetails&id=${encodeURIComponent(remoteId)}`, {
      label: "YouTube status",
      headers: auth(ctx.account.accessToken),
      classify,
    });
    const v = r.data.items?.[0];
    if (!v) throw permanent("YouTube video not found after upload (it may have been deleted)", "not_found");
    const s = v.status?.uploadStatus;
    if (s === "processed" || s === "uploaded" && v.processingDetails?.processingStatus === "succeeded") {
      return { status: "published", remoteId, url: `https://www.youtube.com/watch?v=${remoteId}` };
    }
    if (s === "rejected") throw permanent(`YouTube rejected the video: ${v.status?.rejectionReason ?? "unknown reason"}`, "rejected");
    if (s === "failed") throw permanent(`YouTube processing failed: ${v.status?.failureReason ?? "unknown reason"}`, "failed");
    if (s === "deleted") throw permanent("The video was deleted on YouTube", "deleted");
    return { status: "processing", remoteId, checkAfterSec: 60 };
  },

  async fetchMetrics({ accessToken, remoteId }) {
    const r = await platformFetch(`${API}/videos?part=statistics&id=${encodeURIComponent(remoteId)}`, {
      label: "YouTube statistics",
      headers: auth(accessToken),
      classify,
    });
    const st = r.data.items?.[0]?.statistics;
    if (!st) return null;
    const n = (x: unknown) => (x === undefined ? null : Number(x));
    return { views: n(st.viewCount), likes: n(st.likeCount), comments: n(st.commentCount), shares: null };
  },
};

/** Returns the next byte offset to send, or the video resource when the upload already completed. */
async function queryOffset(uploadUrl: string, total: number): Promise<number | Record<string, any>> {
  let res: Response;
  try {
    res = await fetch(uploadUrl, { method: "PUT", headers: { "content-length": "0", "content-range": `bytes */${total}` }, signal: AbortSignal.timeout(60_000) });
  } catch (err) {
    throw transient(`YouTube upload status check failed: ${(err as Error).message}`, "network");
  }
  if (res.status === 308) {
    const range = res.headers.get("range");
    return range ? Number(range.split("-")[1]) + 1 : 0;
  }
  if (res.status === 200 || res.status === 201) return (await res.json()) as Record<string, any>;
  if (res.status === 404 || res.status === 410) throw transient("YouTube upload session expired", "session_expired");
  if (res.status >= 500) throw transient(`YouTube upload status HTTP ${res.status}`);
  const data = await res.json().catch(() => null);
  throw classify(res.status, data, res.headers) ?? permanent(`YouTube upload status HTTP ${res.status}`);
}

async function finishUpload(ctx: PublishContext, video: any): Promise<PublishOutcome> {
  const id = video?.id as string | undefined;
  if (!id) throw transient("YouTube finished the upload without returning a video id");
  await ctx.saveState({ ytUploadUrl: null, ytVideoId: id });
  const requested = (ctx.post.options.privacy as string) ?? "private";
  const applied = video?.status?.privacyStatus;
  await ctx.log("uploaded", `YouTube accepted the upload (video ${id})`, { privacy: applied });
  if (applied && applied !== requested) {
    await ctx.log("privacy_restricted", `You asked for "${requested}" but YouTube set the video to "${applied}". Unaudited API projects are restricted to private uploads.`);
  }
  if (ctx.post.options.uploadThumbnail && ctx.video.thumbnailKey) {
    const img = await ctx.readThumbnail();
    if (img) {
      const r = await fetch(`${UPLOAD}/thumbnails/set?videoId=${id}`, {
        method: "POST",
        headers: { ...auth(ctx.account.accessToken), "content-type": "image/jpeg" },
        body: new Uint8Array(img),
      }).catch(() => null);
      if (!r?.ok) await ctx.log("thumbnail_skipped", "Custom thumbnail was not applied (requires a verified channel)");
    }
  }
  return { status: "processing", remoteId: id, checkAfterSec: 30 };
}
