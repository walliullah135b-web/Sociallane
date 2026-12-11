import { env } from "../env";
import { composeBody } from "../safety/content";
import { authError, permanent, rateLimited, transient } from "../publishing/errors";
import { expiresIn, form, platformFetch, type Classifier } from "./http";
import type { PlatformAdapter, PublishContext } from "./types";

/**
 * TikTok Content Posting API — Direct Post (FILE_UPLOAD).
 * Docs: https://developers.tiktok.com/doc/content-posting-api-reference-direct-post
 *       https://developers.tiktok.com/doc/content-sharing-guidelines
 */
const API = "https://open.tiktokapis.com/v2";
const MB = 1024 * 1024;

const classify: Classifier = (status, data, headers) => {
  const code: string | undefined = data?.error?.code;
  if (!code || code === "ok") return null;
  const msg = `TikTok: ${data.error.message || code}`;
  switch (code) {
    case "access_token_invalid":
    case "invalid_token":
      return authError(msg, code);
    case "scope_not_authorized":
    case "scope_permission_missed":
      return authError(`${msg}. Reconnect TikTok and allow posting.`, code);
    case "rate_limit_exceeded":
      return rateLimited(msg, Number(headers.get("retry-after")) || 60, code);
    case "spam_risk_too_many_posts":
    case "spam_risk_too_many_pending_share":
      return rateLimited(`${msg}. TikTok limits how many posts a creator can make per day.`, 12 * 3600, code);
    case "spam_risk_user_banned_from_posting":
    case "spam_risk":
      return permanent(`${msg}. TikTok has restricted posting for this account.`, code);
    case "unaudited_client_can_only_post_to_private_accounts":
      return permanent("TikTok: this app has not passed TikTok's audit yet, so it can only post to accounts set to private.", code);
    case "privacy_level_option_mismatch":
      return permanent("TikTok: the selected privacy option is no longer available for this creator. Edit the post and choose again.", code);
    case "internal_error":
      return transient(msg, code);
    default:
      return status >= 500 ? transient(msg, code) : permanent(msg, code);
  }
};

function creds() {
  const { TIKTOK_CLIENT_KEY, TIKTOK_CLIENT_SECRET } = env();
  if (!TIKTOK_CLIENT_KEY || !TIKTOK_CLIENT_SECRET) throw permanent("TikTok integration is not configured");
  return { key: TIKTOK_CLIENT_KEY, secret: TIKTOK_CLIENT_SECRET };
}

const bearer = (t: string) => ({ authorization: `Bearer ${t}`, "content-type": "application/json; charset=UTF-8" });

export interface TikTokCreatorInfo {
  creator_avatar_url?: string;
  creator_username?: string;
  creator_nickname?: string;
  privacy_level_options: string[];
  comment_disabled: boolean;
  duet_disabled: boolean;
  stitch_disabled: boolean;
  max_video_post_duration_sec: number;
}

/** Must be queried before posting; the composer shows these exact options (TikTok UX requirement). */
export async function tiktokCreatorInfo(accessToken: string): Promise<TikTokCreatorInfo> {
  const r = await platformFetch(`${API}/post/publish/creator_info/query/`, {
    label: "TikTok creator info",
    method: "POST",
    headers: bearer(accessToken),
    body: "{}",
    classify,
  });
  return r.data.data;
}

/** TikTok chunk rules: 5–64 MB chunks; the last chunk absorbs the remainder (up to 128 MB). */
export function tiktokChunkPlan(size: number, preferred = 10 * MB) {
  if (size <= 64 * MB) return { chunkSize: size, count: 1 };
  const chunkSize = Math.min(64 * MB, Math.max(5 * MB, preferred));
  return { chunkSize, count: Math.floor(size / chunkSize) };
}

export const tiktok: PlatformAdapter = {
  platform: "TIKTOK",
  label: "TikTok",
  usesPkce: false,
  requirements: [
    "A TikTok developer app with Login Kit and the Content Posting API (Direct Post) enabled, and the video.publish scope approved.",
    "Until TikTok audits the app, posts can only go to accounts set to private (SELF_ONLY), and at most 5 users can post in 24 hours.",
    "TikTok requires the creator to pick a privacy level from the options TikTok returns (no default), to see their nickname before posting, and to confirm commercial-content disclosure and the Music Usage Confirmation. The composer enforces this.",
    "Creators can make a limited number of API posts per day (around 15, shared across all apps).",
  ],
  isConfigured: () => Boolean(env().TIKTOK_CLIENT_KEY && env().TIKTOK_CLIENT_SECRET),
  scopes: () => ["user.info.basic", "video.publish", ...(process.env.TIKTOK_ENABLE_VIDEO_LIST === "true" ? ["video.list"] : [])],

  authorizeUrl({ state, redirectUri }) {
    const u = new URL("https://www.tiktok.com/v2/auth/authorize/");
    u.search = form({ client_key: creds().key, scope: this.scopes().join(","), response_type: "code", redirect_uri: redirectUri, state }).toString();
    return u.toString();
  },

  async exchangeCode({ code, redirectUri }) {
    const c = creds();
    const t = await platformFetch(`${API}/oauth/token/`, {
      label: "TikTok token exchange",
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: form({ client_key: c.key, client_secret: c.secret, code, grant_type: "authorization_code", redirect_uri: redirectUri }),
      classify: (s, d) => (d?.error ? permanent(`TikTok: ${d.error_description ?? d.error}`, String(d.error)) : null),
    });
    if (t.data.error) throw permanent(`TikTok: ${t.data.error_description ?? t.data.error}`);
    const scopes = String(t.data.scope ?? "").split(",").filter(Boolean);
    if (!scopes.includes("video.publish")) throw permanent("TikTok posting permission (video.publish) was not granted.");
    const info = await platformFetch(`${API}/user/info/?fields=open_id,avatar_url,display_name,username`, {
      label: "TikTok user info",
      headers: bearer(t.data.access_token),
      classify,
    });
    const u = info.data.data?.user ?? {};
    return [
      {
        externalId: t.data.open_id,
        displayName: u.display_name ?? "TikTok account",
        username: u.username ?? null,
        avatarUrl: u.avatar_url ?? null,
        tokens: {
          accessToken: t.data.access_token,
          refreshToken: t.data.refresh_token,
          expiresAt: expiresIn(t.data.expires_in),
          refreshExpiresAt: expiresIn(t.data.refresh_expires_in),
          scopes,
        },
      },
    ];
  },

  async refresh({ refreshToken }) {
    if (!refreshToken) throw authError("Missing TikTok refresh token; reconnect TikTok");
    const c = creds();
    const r = await platformFetch(`${API}/oauth/token/`, {
      label: "TikTok token refresh",
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: form({ client_key: c.key, client_secret: c.secret, grant_type: "refresh_token", refresh_token: refreshToken }),
      classify: (s, d) => (d?.error ? authError(`TikTok: ${d.error_description ?? d.error}`, String(d.error)) : null),
    });
    if (r.data.error) throw authError(`TikTok: ${r.data.error_description ?? r.data.error}`);
    return {
      accessToken: r.data.access_token,
      refreshToken: r.data.refresh_token ?? refreshToken,
      expiresAt: expiresIn(r.data.expires_in),
      refreshExpiresAt: expiresIn(r.data.refresh_expires_in),
      scopes: String(r.data.scope ?? "").split(",").filter(Boolean),
    };
  },

  async revoke({ accessToken }) {
    const c = creds();
    await platformFetch(`${API}/oauth/revoke/`, {
      label: "TikTok revoke",
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: form({ client_key: c.key, client_secret: c.secret, token: accessToken }),
    });
  },

  async healthCheck({ accessToken }) {
    await tiktokCreatorInfo(accessToken);
  },

  async publish(ctx) {
    const { post, video } = ctx;
    const o = post.options;
    if (ctx.state.ttUploadDone && ctx.state.ttPublishId) return this.checkStatus(ctx, null);

    // Validate the creator's current options right before posting (TikTok requirement).
    const info = await tiktokCreatorInfo(ctx.account.accessToken);
    const privacy = o.privacyLevel as string | undefined;
    if (!privacy) throw permanent("Choose a TikTok privacy level for this post");
    if (!info.privacy_level_options.includes(privacy))
      throw permanent(`Privacy "${privacy}" is not available for this creator now (options: ${info.privacy_level_options.join(", ")})`, "privacy_level_option_mismatch");
    if (video.durationSec && video.durationSec > info.max_video_post_duration_sec)
      throw permanent(`Video is longer than this creator's ${info.max_video_post_duration_sec}s TikTok limit`);
    if (o.musicConsent !== true) throw permanent("TikTok requires agreeing to the Music Usage Confirmation before posting");
    if (o.brandedContent && privacy === "SELF_ONLY") throw permanent("Branded content cannot be posted as private (Only me) on TikTok");

    const { chunkSize, count } = tiktokChunkPlan(video.sizeBytes);
    const init = await platformFetch(`${API}/post/publish/video/init/`, {
      label: "TikTok publish init",
      method: "POST",
      headers: bearer(ctx.account.accessToken),
      body: JSON.stringify({
        post_info: {
          title: composeBody("TIKTOK", post),
          privacy_level: privacy,
          disable_comment: Boolean(o.disableComment) || info.comment_disabled,
          disable_duet: Boolean(o.disableDuet) || info.duet_disabled,
          disable_stitch: Boolean(o.disableStitch) || info.stitch_disabled,
          brand_content_toggle: Boolean(o.brandedContent),
          brand_organic_toggle: Boolean(o.yourBrand),
          is_aigc: Boolean(o.aiGeneratedContent),
        },
        source_info: { source: "FILE_UPLOAD", video_size: video.sizeBytes, chunk_size: chunkSize, total_chunk_count: count },
      }),
      classify,
    });
    const { publish_id, upload_url } = init.data.data;
    await ctx.saveState({ ttPublishId: publish_id, ttUploadDone: false });
    await ctx.log("init", `TikTok upload initialised (publish_id ${publish_id})`);

    // Nothing becomes public until every chunk is uploaded, so an interrupted
    // upload is safe to restart with a fresh init.
    for (let i = 0; i < count; i++) {
      const start = i * chunkSize;
      const end = i === count - 1 ? video.sizeBytes - 1 : start + chunkSize - 1;
      const bytes = await ctx.readRange(start, end);
      await platformFetch(upload_url, {
        label: `TikTok upload chunk ${i + 1}/${count}`,
        method: "PUT",
        headers: { "content-type": video.mimeType === "video/quicktime" ? "video/quicktime" : video.mimeType, "content-length": String(bytes.length), "content-range": `bytes ${start}-${end}/${video.sizeBytes}` },
        body: new Uint8Array(bytes),
        okStatuses: [200, 201, 206],
        timeoutMs: 10 * 60_000,
      }).catch(async (err) => {
        await ctx.saveState({ ttPublishId: null });
        throw err;
      });
    }
    await ctx.saveState({ ttUploadDone: true });
    await ctx.log("uploaded", "Video uploaded to TikTok; waiting for TikTok to process and publish");
    return { status: "processing", remoteId: null, checkAfterSec: 20 };
  },

  async checkStatus(ctx) {
    const r = await platformFetch(`${API}/post/publish/status/fetch/`, {
      label: "TikTok status",
      method: "POST",
      headers: bearer(ctx.account.accessToken),
      body: JSON.stringify({ publish_id: ctx.state.ttPublishId }),
      classify,
    });
    const d = r.data.data ?? {};
    if (d.status === "FAILED") throw permanent(`TikTok failed to publish: ${d.fail_reason ?? "unknown reason"}`, d.fail_reason);
    if (d.status === "PUBLISH_COMPLETE") {
      const postId: string | undefined = d.publicaly_available_post_id?.[0] ?? d.publicly_available_post_id?.[0];
      const user = ctx.account.username;
      return {
        status: "published",
        remoteId: postId ? String(postId) : String(ctx.state.ttPublishId),
        url: postId && user ? `https://www.tiktok.com/@${user}/video/${postId}` : null,
      };
    }
    return { status: "processing", remoteId: null, checkAfterSec: 20 };
  },

  async fetchMetrics({ accessToken, remoteId, scopes }) {
    if (!scopes.includes("video.list")) return null;
    const r = await platformFetch(`${API}/video/query/?fields=id,view_count,like_count,comment_count,share_count`, {
      label: "TikTok metrics",
      method: "POST",
      headers: bearer(accessToken),
      body: JSON.stringify({ filters: { video_ids: [remoteId] } }),
      classify,
    });
    const v = r.data.data?.videos?.[0];
    return v ? { views: v.view_count ?? null, likes: v.like_count ?? null, comments: v.comment_count ?? null, shares: v.share_count ?? null } : null;
  },
};

export type { PublishContext };
