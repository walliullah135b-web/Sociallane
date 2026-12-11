import { env } from "../env";
import { composeBody } from "../safety/content";
import { authError, permanent, PublishError, rateLimited } from "../publishing/errors";
import { expiresIn, form, platformFetch, retryAfter, type Classifier } from "./http";
import type { PlatformAdapter } from "./types";

/**
 * X API v2 — OAuth 2.0 (PKCE) user context, chunked media upload, create Post.
 * Docs: https://docs.x.com/x-api/media/quickstart/media-upload-chunked
 *       https://docs.x.com/x-api/posts/manage-tweets/introduction
 * X API access is billed pay-per-use. Every post (and every metrics read) costs credits.
 */
const API = "https://api.x.com/2";
const CHUNK = 4 * 1024 * 1024;

const classify: Classifier = (status, data, headers) => {
  const detail: string = data?.detail ?? data?.errors?.[0]?.message ?? data?.title ?? `HTTP ${status}`;
  const msg = `X: ${detail}`;
  if (status === 401) return authError(msg, "x_401");
  if (status === 429) return rateLimited(msg, retryAfter(headers) ?? 900, "x_429");
  if (status === 402 || /credit|payment|billing/i.test(detail))
    return permanent("X: your X developer account has no API credits left. Add credits in the X Developer Console.", "x_credits");
  if (status === 403 && /duplicate/i.test(detail)) return permanent("X rejected this as a duplicate post (X does not allow identical posts).", "x_duplicate");
  if (status === 403) return permanent(`${msg}. Check the app's permissions (Read and write) and access level.`, "x_403");
  return null;
};

function creds() {
  const { X_CLIENT_ID, X_CLIENT_SECRET } = env();
  if (!X_CLIENT_ID || env().X_ENABLE_PAID_API !== "true") throw permanent("X integration is not enabled on this server (X's API is paid; see docs/PLATFORMS.md)");
  return { id: X_CLIENT_ID, secret: X_CLIENT_SECRET };
}

function tokenHeaders(): Record<string, string> {
  const c = creds();
  const h: Record<string, string> = { "content-type": "application/x-www-form-urlencoded" };
  if (c.secret) h.authorization = `Basic ${Buffer.from(`${c.id}:${c.secret}`).toString("base64")}`;
  return h;
}

const bearer = (t: string) => ({ authorization: `Bearer ${t}` });

export const x: PlatformAdapter = {
  platform: "X",
  label: "X (Twitter)",
  usesPkce: true,
  metricsCostMoney: true,
  requirements: [
    "An X developer account and a Project/App with OAuth 2.0 enabled (type: Web App, confidential client) and Read and write permissions.",
    "X API access is pay-per-use: you buy credits and each post is charged (about $0.015 per post at the time of writing; posts with links cost more). There is no reliable free tier for new developers.",
    "Video limits for standard accounts: up to 140 seconds, 512 MB, MP4/MOV. Longer videos need X Premium.",
    "Reading engagement metrics also costs credits, so SocialLane only fetches X metrics when you ask for them.",
    "Because of this cost, the server administrator must set X_ENABLE_PAID_API=true to switch the integration on. Without it, use “Share on X manually”, which opens X’s own compose window with your text prefilled (free, but you post it yourself and attach the video yourself).",
  ],
  isConfigured: () => env().X_ENABLE_PAID_API === "true" && Boolean(env().X_CLIENT_ID),
  scopes: () => ["tweet.read", "tweet.write", "users.read", "media.write", "offline.access"],

  authorizeUrl({ state, codeChallenge, redirectUri }) {
    const u = new URL("https://x.com/i/oauth2/authorize");
    u.search = form({
      response_type: "code",
      client_id: creds().id,
      redirect_uri: redirectUri,
      scope: this.scopes().join(" "),
      state,
      code_challenge: codeChallenge,
      code_challenge_method: "S256",
    }).toString();
    return u.toString();
  },

  async exchangeCode({ code, codeVerifier, redirectUri }) {
    const t = await platformFetch(`${API}/oauth2/token`, {
      label: "X token exchange",
      method: "POST",
      headers: tokenHeaders(),
      body: form({ grant_type: "authorization_code", code, redirect_uri: redirectUri, code_verifier: codeVerifier, client_id: creds().id }),
      classify,
    });
    const me = await platformFetch(`${API}/users/me?user.fields=profile_image_url,username,name`, {
      label: "X profile",
      headers: bearer(t.data.access_token),
      classify,
    });
    const u = me.data.data;
    return [
      {
        externalId: u.id,
        displayName: u.name,
        username: u.username,
        avatarUrl: u.profile_image_url ?? null,
        tokens: {
          accessToken: t.data.access_token,
          refreshToken: t.data.refresh_token ?? null,
          expiresAt: expiresIn(t.data.expires_in),
          scopes: String(t.data.scope ?? "").split(" ").filter(Boolean),
        },
      },
    ];
  },

  // X rotates refresh tokens: the new one must be saved, the old one stops working.
  async refresh({ refreshToken }) {
    if (!refreshToken) throw authError("Missing X refresh token; reconnect X");
    const r = await platformFetch(`${API}/oauth2/token`, {
      label: "X token refresh",
      method: "POST",
      headers: tokenHeaders(),
      body: form({ grant_type: "refresh_token", refresh_token: refreshToken, client_id: creds().id }),
      classify: (status, data) => (status === 400 || status === 401 ? authError(`X: ${data?.error_description ?? "refresh failed"}; reconnect X`, "x_refresh") : null),
    });
    return {
      accessToken: r.data.access_token,
      refreshToken: r.data.refresh_token ?? refreshToken,
      expiresAt: expiresIn(r.data.expires_in),
      scopes: String(r.data.scope ?? "").split(" ").filter(Boolean),
    };
  },

  async revoke({ accessToken, refreshToken }) {
    for (const [token, hint] of [[refreshToken, "refresh_token"], [accessToken, "access_token"]] as const) {
      if (!token) continue;
      await platformFetch(`${API}/oauth2/revoke`, {
        label: "X revoke",
        method: "POST",
        headers: tokenHeaders(),
        body: form({ token, token_type_hint: hint, client_id: creds().id }),
        okStatuses: [200, 400],
      });
    }
  },

  async publish(ctx) {
    const { video } = ctx;
    const token = ctx.account.accessToken;
    let mediaId = ctx.state.xMediaId as string | undefined;
    if (mediaId && ctx.state.xMediaFinalized) return this.checkStatus(ctx, null);

    if (!mediaId) {
      const init = await platformFetch(`${API}/media/upload/initialize`, {
        label: "X media initialize",
        method: "POST",
        headers: { ...bearer(token), "content-type": "application/json" },
        body: JSON.stringify({ media_type: video.mimeType === "video/quicktime" ? "video/quicktime" : "video/mp4", total_bytes: video.sizeBytes, media_category: "tweet_video" }),
        classify,
      });
      mediaId = String(init.data.data.id);
      await ctx.saveState({ xMediaId: mediaId, xMediaFinalized: false });
    }

    const segments = Math.ceil(video.sizeBytes / CHUNK);
    for (let i = 0; i < segments; i++) {
      const start = i * CHUNK;
      const end = Math.min(start + CHUNK, video.sizeBytes) - 1;
      const bytes = await ctx.readRange(start, end);
      const fd = new FormData();
      fd.set("segment_index", String(i));
      fd.set("media", new Blob([new Uint8Array(bytes)]), "chunk");
      await platformFetch(`${API}/media/upload/${mediaId}/append`, {
        label: `X media append ${i + 1}/${segments}`,
        method: "POST",
        headers: bearer(token),
        body: fd,
        classify,
        timeoutMs: 5 * 60_000,
      });
    }
    const fin = await platformFetch(`${API}/media/upload/${mediaId}/finalize`, { label: "X media finalize", method: "POST", headers: bearer(token), classify });
    await ctx.saveState({ xMediaFinalized: true });
    await ctx.log("media_uploaded", `Video uploaded to X (media ${mediaId})`);
    const pi = fin.data.data?.processing_info;
    if (pi && pi.state !== "succeeded") return { status: "processing", remoteId: null, checkAfterSec: pi.check_after_secs ?? 5 };
    return this.checkStatus(ctx, null);
  },

  async checkStatus(ctx, remoteId) {
    if (remoteId) return { status: "published", remoteId, url: ctx.account.username ? `https://x.com/${ctx.account.username}/status/${remoteId}` : null };
    const token = ctx.account.accessToken;
    const mediaId = ctx.state.xMediaId as string;
    const st = await platformFetch(`${API}/media/upload?command=STATUS&media_id=${encodeURIComponent(mediaId)}`, {
      label: "X media status",
      headers: bearer(token),
      classify,
    });
    const pi = st.data.data?.processing_info;
    if (pi?.state === "failed") throw permanent(`X could not process the video: ${pi.error?.message ?? pi.error?.name ?? "unknown error"}`, "x_media_failed");
    if (pi && pi.state !== "succeeded") return { status: "processing", remoteId: null, checkAfterSec: pi.check_after_secs ?? 5 };

    // Creating the post is the irreversible step. Never repeat it if a previous attempt's outcome is unknown.
    if (ctx.state.finalCallStartedAt)
      throw new PublishError("UNKNOWN_OUTCOME", "A previous attempt to create this post on X did not complete cleanly. Check your X profile before retrying.");
    await ctx.saveState({ finalCallStartedAt: new Date().toISOString() });
    let r;
    try {
      r = await platformFetch(`${API}/tweets`, {
        label: "X create post",
        method: "POST",
        headers: { ...bearer(token), "content-type": "application/json" },
        body: JSON.stringify({ text: composeBody("X", ctx.post), media: { media_ids: [mediaId] } }),
        classify,
      });
    } catch (err) {
      if (err instanceof PublishError && err.kind === "TRANSIENT")
        throw new PublishError("UNKNOWN_OUTCOME", `${err.message}. The post may or may not have been created on X; check your profile before retrying.`);
      await ctx.saveState({ finalCallStartedAt: null });
      throw err;
    }
    const id = String(r.data.data.id);
    await ctx.saveState({ finalCallStartedAt: null, xPostId: id });
    return { status: "published", remoteId: id, url: ctx.account.username ? `https://x.com/${ctx.account.username}/status/${id}` : `https://x.com/i/web/status/${id}` };
  },

  async fetchMetrics({ accessToken, remoteId }) {
    const r = await platformFetch(`${API}/tweets/${encodeURIComponent(remoteId)}?tweet.fields=public_metrics`, {
      label: "X metrics",
      headers: bearer(accessToken),
      classify,
    });
    const m = r.data.data?.public_metrics;
    if (!m) return null;
    return { views: m.impression_count ?? null, likes: m.like_count ?? null, comments: m.reply_count ?? null, shares: (m.retweet_count ?? 0) + (m.quote_count ?? 0) };
  },
};
