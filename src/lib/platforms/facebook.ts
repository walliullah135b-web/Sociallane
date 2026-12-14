import { env } from "../env";
import { composeBody } from "../safety/content";
import { permanent, PublishError } from "../publishing/errors";
import { form, platformFetch } from "./http";
import { graphVersion, metaClassify } from "./meta";
import type { PlatformAdapter, PublishContext } from "./types";

/**
 * Facebook Pages video publishing via the official Graph API.
 * Docs: https://developers.facebook.com/docs/video-api/guides/publishing
 * Page access tokens obtained from a long-lived user token do not expire, but
 * they stop working if the user changes their password or removes the app.
 */
const G = () => `https://graph.facebook.com/${graphVersion()}`;
const GV = () => `https://graph-video.facebook.com/${graphVersion()}`;
const classify = metaClassify("Facebook");

function creds() {
  const { META_APP_ID, META_APP_SECRET } = env();
  if (!META_APP_ID || !META_APP_SECRET) throw permanent("Facebook integration is not configured");
  return { id: META_APP_ID, secret: META_APP_SECRET };
}

export const facebook: PlatformAdapter = {
  platform: "FACEBOOK",
  label: "Facebook",
  usesPkce: false,
  requirements: [
    "A Meta developer app (Business type) with Facebook Login.",
    "Permissions pages_show_list, pages_read_engagement and pages_manage_posts. Using them for people who aren't app admins, developers or testers requires App Review and Business Verification.",
    "You can publish only to Facebook Pages you manage, not to personal profiles (Meta removed that API).",
    "Server: Meta downloads the video from a short-lived private link, so your storage must be reachable over HTTPS. Mac app: videos are uploaded directly and posted as Reels (vertical 9:16, 3 to 90 seconds).",
  ],
  isConfigured: () => Boolean(env().META_APP_ID && env().META_APP_SECRET),
  scopes: () => ["pages_show_list", "pages_read_engagement", "pages_manage_posts"],

  authorizeUrl({ state, redirectUri }) {
    const u = new URL(`https://www.facebook.com/${graphVersion()}/dialog/oauth`);
    u.search = form({ client_id: creds().id, redirect_uri: redirectUri, state, response_type: "code", scope: this.scopes().join(",") }).toString();
    return u.toString();
  },

  async exchangeCode({ code, redirectUri }) {
    const c = creds();
    const short = await platformFetch(`${G()}/oauth/access_token?${form({ client_id: c.id, client_secret: c.secret, redirect_uri: redirectUri, code })}`, {
      label: "Facebook token exchange",
      classify,
    });
    const long = await platformFetch(
      `${G()}/oauth/access_token?${form({ grant_type: "fb_exchange_token", client_id: c.id, client_secret: c.secret, fb_exchange_token: short.data.access_token })}`,
      { label: "Facebook long-lived token", classify },
    );
    const pages = await platformFetch(
      `${G()}/me/accounts?${form({ fields: "id,name,access_token,picture{url},tasks", limit: 100, access_token: long.data.access_token })}`,
      { label: "Facebook pages", classify },
    );
    const usable = (pages.data.data ?? []).filter((p: any) => !p.tasks || p.tasks.includes("CREATE_CONTENT"));
    if (!usable.length) throw permanent("No Facebook Pages found where you can create content. Select at least one Page during login.");
    return usable.map((p: any) => ({
      externalId: p.id,
      displayName: p.name,
      username: null,
      avatarUrl: p.picture?.data?.url ?? null,
      tokens: { accessToken: p.access_token, refreshToken: null, expiresAt: null, scopes: this.scopes() },
      meta: { kind: "page" },
    }));
  },

  async healthCheck({ accessToken, externalId }) {
    await platformFetch(`${G()}/${externalId}?fields=id&access_token=${encodeURIComponent(accessToken)}`, { label: "Facebook health check", classify });
  },

  async publish(ctx) {
    if (ctx.state.fbVideoId) return this.checkStatus(ctx, ctx.state.fbVideoId as string);
    // The Mac app has no public link Meta could download from: send the file itself as a Reel.
    if (process.env.SOCIALLANE_DESKTOP === "1" || ctx.state.fbReelId) return publishReel(ctx);
    if (ctx.state.finalCallStartedAt)
      throw new PublishError("UNKNOWN_OUTCOME", "A previous attempt to post this video to Facebook did not complete cleanly. Check the Page before retrying.");
    const fileUrl = await ctx.publicVideoUrl(6 * 3600);
    const body = form({
      access_token: ctx.account.accessToken,
      file_url: fileUrl,
      title: ctx.post.title || undefined,
      description: composeBody("FACEBOOK", ctx.post),
    });
    // This single request creates the post. If its outcome is unknown, we must not repeat it.
    await ctx.saveState({ finalCallStartedAt: new Date().toISOString() });
    let r;
    try {
      r = await platformFetch(`${GV()}/${ctx.account.externalId}/videos`, { label: "Facebook video publish", method: "POST", body, classify, timeoutMs: 120_000 });
    } catch (err) {
      if (err instanceof PublishError && (err.kind === "TRANSIENT")) throw new PublishError("UNKNOWN_OUTCOME", `${err.message}. The video may or may not have been posted.`);
      await ctx.saveState({ finalCallStartedAt: null });
      throw err;
    }
    const id = r.data.id as string;
    await ctx.saveState({ fbVideoId: id, finalCallStartedAt: null });
    await ctx.log("submitted", `Facebook accepted the video (id ${id}); waiting for processing`);
    return { status: "processing", remoteId: id, checkAfterSec: 30 };
  },

  async checkStatus(ctx, remoteId) {
    if (!remoteId) throw permanent("Missing Facebook video id");
    const r = await platformFetch(
      `${G()}/${remoteId}?fields=status,permalink_url&access_token=${encodeURIComponent(ctx.account.accessToken)}`,
      { label: "Facebook video status", classify },
    );
    const st = r.data.status ?? {};
    if (st.video_status === "error") throw permanent(`Facebook could not process the video: ${st.processing_phase?.error?.message ?? "unknown error"}`, "processing_error");
    const phase = st.publishing_phase?.status;
    if (st.video_status === "ready" && (!phase || phase === "complete")) {
      const link = r.data.permalink_url as string | undefined;
      return { status: "published", remoteId, url: link ? (link.startsWith("http") ? link : `https://www.facebook.com${link}`) : null };
    }
    if (phase === "error") throw permanent("Facebook failed to publish the video", "publish_error");
    return { status: "processing", remoteId, checkAfterSec: 45 };
  },

  async fetchMetrics({ accessToken, remoteId }) {
    const r = await platformFetch(
      `${G()}/${remoteId}?fields=likes.summary(true).limit(0),comments.summary(true).limit(0)&access_token=${encodeURIComponent(accessToken)}`,
      { label: "Facebook metrics", classify },
    );
    return {
      views: null, // requires the read_insights permission
      likes: r.data.likes?.summary?.total_count ?? null,
      comments: r.data.comments?.summary?.total_count ?? null,
      shares: null,
    };
  },
};


/** Facebook Reels requirements (Meta): vertical 9:16 video, 3 to 90 seconds. */
export function reelEligible(v: { width: number | null; height: number | null; durationSec: number | null }) {
  if (!v.width || !v.height || v.durationSec == null) return false;
  const ratio = v.width / v.height;
  return Math.abs(ratio - 9 / 16) < 0.02 && v.durationSec >= 3 && v.durationSec <= 90 && v.width >= 540;
}

const REEL_CHUNK = 32 * 1024 * 1024;

/**
 * Page Reel with the file uploaded directly (no public URL needed):
 *   1. POST /{page-id}/video_reels upload_phase=start  → video_id
 *   2. POST https://rupload.facebook.com/video-upload/{version}/{video_id} with the bytes
 *      (headers Authorization: OAuth <page token>, offset, file_size)
 *   3. POST /{page-id}/video_reels upload_phase=finish video_state=PUBLISHED  → publishes
 * Each step is checkpointed so a restart resumes instead of posting twice.
 */
async function publishReel(ctx: PublishContext) {
  const v = ctx.video;
  if (!reelEligible(v))
    throw permanent(
      "On SocialLane for Mac, Facebook videos are posted as Reels, which must be vertical (9:16) and 3 to 90 seconds long. This video doesn't fit; use a vertical cut or post it from Facebook directly.",
      "fb_reel_format",
    );
  const token = ctx.account.accessToken;
  const page = ctx.account.externalId;
  let id = ctx.state.fbReelId as string | undefined;
  if (!id) {
    const r = await platformFetch(`${G()}/${page}/video_reels`, { label: "Facebook reel start", method: "POST", body: form({ upload_phase: "start", access_token: token }), classify });
    id = String(r.data.video_id);
    await ctx.saveState({ fbReelId: id, fbReelOffset: 0 });
  }
  if (!ctx.state.fbReelUploaded) {
    let offset = Number(ctx.state.fbReelOffset ?? 0);
    while (offset < v.sizeBytes) {
      const end = Math.min(offset + REEL_CHUNK, v.sizeBytes) - 1;
      const bytes = await ctx.readRange(offset, end);
      await platformFetch(`https://rupload.facebook.com/video-upload/${graphVersion()}/${id}`, {
        label: "Facebook reel upload",
        method: "POST",
        headers: { authorization: `OAuth ${token}`, offset: String(offset), file_size: String(v.sizeBytes), "content-type": "application/octet-stream" },
        body: new Uint8Array(bytes),
        classify,
        timeoutMs: 300_000,
      });
      offset = end + 1;
      await ctx.saveState({ fbReelOffset: offset });
    }
    await ctx.saveState({ fbReelUploaded: true });
    await ctx.log("uploaded", `Uploaded ${v.sizeBytes} bytes to Facebook`);
  }
  if (ctx.state.finalCallStartedAt)
    throw new PublishError("UNKNOWN_OUTCOME", "A previous attempt to publish this Reel did not complete cleanly. Check the Page before retrying.");
  await ctx.saveState({ finalCallStartedAt: new Date().toISOString() });
  try {
    await platformFetch(`${G()}/${page}/video_reels`, {
      label: "Facebook reel publish",
      method: "POST",
      body: form({ upload_phase: "finish", video_id: id, video_state: "PUBLISHED", description: composeBody("FACEBOOK", ctx.post), title: ctx.post.title || undefined, access_token: token }),
      classify,
      timeoutMs: 120_000,
    });
  } catch (err) {
    if (err instanceof PublishError && err.kind === "TRANSIENT") throw new PublishError("UNKNOWN_OUTCOME", `${err.message}. The Reel may or may not have been posted.`);
    await ctx.saveState({ finalCallStartedAt: null });
    throw err;
  }
  await ctx.saveState({ fbVideoId: id, finalCallStartedAt: null });
  await ctx.log("submitted", `Facebook accepted the Reel (id ${id}); waiting for processing`);
  return { status: "processing" as const, remoteId: id, checkAfterSec: 30 };
}
