import { env } from "../env";
import { composeBody } from "../safety/content";
import { permanent, PublishError, rateLimited } from "../publishing/errors";
import { expiresIn, form, platformFetch } from "./http";
import { graphVersion, metaClassify } from "./meta";
import type { PlatformAdapter, PublishContext } from "./types";

/**
 * Instagram API with Instagram Login — Reels publishing for professional
 * (Business/Creator) accounts.
 * Docs: https://developers.facebook.com/docs/instagram-platform/content-publishing
 */
const G = () => `https://graph.instagram.com/${graphVersion()}`;
const classify = metaClassify("Instagram");

function creds() {
  const { INSTAGRAM_APP_ID, INSTAGRAM_APP_SECRET } = env();
  if (!INSTAGRAM_APP_ID || !INSTAGRAM_APP_SECRET) throw permanent("Instagram integration is not configured");
  return { id: INSTAGRAM_APP_ID, secret: INSTAGRAM_APP_SECRET };
}

export const instagram: PlatformAdapter = {
  platform: "INSTAGRAM",
  label: "Instagram",
  usesPkce: false,
  requirements: [
    "An Instagram professional account (Business or Creator). Personal accounts cannot publish via the API.",
    "A Meta app with the Instagram product (Instagram API with Instagram Login) and the instagram_business_basic and instagram_business_content_publish permissions. Other users need App Review.",
    "Videos are published as Reels. Instagram downloads the file from a short-lived private link.",
    "Instagram limits each account to a fixed number of API-published posts per rolling 24 hours (100 at the time of writing). SocialLane checks the live quota before each post.",
  ],
  isConfigured: () => Boolean(env().INSTAGRAM_APP_ID && env().INSTAGRAM_APP_SECRET),
  scopes: () => ["instagram_business_basic", "instagram_business_content_publish"],

  authorizeUrl({ state, redirectUri }) {
    const u = new URL("https://www.instagram.com/oauth/authorize");
    u.search = form({ client_id: creds().id, redirect_uri: redirectUri, response_type: "code", scope: this.scopes().join(","), state }).toString();
    return u.toString();
  },

  async exchangeCode({ code, redirectUri }) {
    const c = creds();
    const short = await platformFetch("https://api.instagram.com/oauth/access_token", {
      label: "Instagram token exchange",
      method: "POST",
      body: form({ client_id: c.id, client_secret: c.secret, grant_type: "authorization_code", redirect_uri: redirectUri, code }),
      classify,
    });
    const s = short.data.data?.[0] ?? short.data;
    const long = await platformFetch(
      `https://graph.instagram.com/access_token?${form({ grant_type: "ig_exchange_token", client_secret: c.secret, access_token: s.access_token })}`,
      { label: "Instagram long-lived token", classify },
    );
    const token = long.data.access_token as string;
    const me = await platformFetch(`${G()}/me?fields=user_id,username,name,profile_picture_url,account_type&access_token=${encodeURIComponent(token)}`, {
      label: "Instagram profile",
      classify,
    });
    const granted = typeof s.permissions === "string" ? s.permissions.split(",") : (s.permissions ?? this.scopes());
    if (!granted.includes("instagram_business_content_publish")) throw permanent("The Instagram publishing permission was not granted. Please reconnect and allow it.");
    return [
      {
        externalId: String(me.data.user_id ?? me.data.id),
        displayName: me.data.name || me.data.username,
        username: me.data.username,
        avatarUrl: me.data.profile_picture_url ?? null,
        tokens: { accessToken: token, refreshToken: null, expiresAt: expiresIn(long.data.expires_in), scopes: granted },
        meta: { accountType: me.data.account_type },
      },
    ];
  },

  // Long-lived Instagram tokens (60 days) are refreshed by exchanging the current token.
  async refresh({ accessToken }) {
    const r = await platformFetch(`https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=${encodeURIComponent(accessToken)}`, {
      label: "Instagram token refresh",
      classify,
    });
    return { accessToken: r.data.access_token, refreshToken: null, expiresAt: expiresIn(r.data.expires_in), scopes: this.scopes() };
  },

  async healthCheck({ accessToken }) {
    await platformFetch(`${G()}/me?fields=user_id&access_token=${encodeURIComponent(accessToken)}`, { label: "Instagram health check", classify });
  },

  async publish(ctx) {
    const token = ctx.account.accessToken;
    const containerId = ctx.state.igContainerId as string | undefined;
    if (containerId) return this.checkStatus(ctx, ctx.state.igMediaId as string | null);

    // Respect the live publishing quota before creating anything.
    const lim = await platformFetch(`${G()}/me/content_publishing_limit?fields=quota_usage,config&access_token=${encodeURIComponent(token)}`, {
      label: "Instagram publishing limit",
      classify,
    }).catch(() => null);
    const q = lim?.data?.data?.[0];
    if (q?.config?.quota_total && q.quota_usage >= q.config.quota_total)
      throw rateLimited(`Instagram publishing quota used up (${q.quota_usage}/${q.config.quota_total} in 24h)`, 3600, "ig_quota");

    if (process.env.SOCIALLANE_DESKTOP === "1")
      // Instagram Login only accepts a public video URL, which the Mac app cannot offer. Direct
      // upload needs Facebook Login for Business; it is not built yet, so say so instead of failing obscurely.
      throw permanent("Instagram publishing is not available in SocialLane for Mac yet: Instagram must download the video from a public link, and this Mac has none. Use the Instagram app for now.", "ig_desktop_unsupported");
    const videoUrl = await ctx.publicVideoUrl(12 * 3600);
    const r = await platformFetch(`${G()}/me/media`, {
      label: "Instagram create container",
      method: "POST",
      body: form({
        media_type: "REELS",
        video_url: videoUrl,
        caption: composeBody("INSTAGRAM", ctx.post),
        share_to_feed: ctx.post.options.shareToFeed === false ? "false" : "true",
        access_token: token,
      }),
      classify,
      timeoutMs: 120_000,
    });
    await ctx.saveState({ igContainerId: r.data.id, igContainerCreatedAt: new Date().toISOString() });
    await ctx.log("container_created", `Instagram media container ${r.data.id} created; Instagram is processing the video`);
    return { status: "processing", remoteId: null, checkAfterSec: 30 };
  },

  async checkStatus(ctx, remoteId) {
    if (remoteId) return { status: "published", remoteId, url: (ctx.state.igPermalink as string) ?? null };
    const token = ctx.account.accessToken;
    const containerId = ctx.state.igContainerId as string;
    const st = await platformFetch(`${G()}/${containerId}?fields=status_code,status&access_token=${encodeURIComponent(token)}`, {
      label: "Instagram container status",
      classify,
    });
    const code = st.data.status_code as string;
    if (code === "ERROR") throw permanent(`Instagram could not process the video: ${st.data.status ?? "unknown error"}`, "ig_container_error");
    if (code === "EXPIRED") {
      await ctx.saveState({ igContainerId: null });
      throw permanent("Instagram container expired before publishing (24h). Retry to upload again.", "ig_container_expired");
    }
    if (code === "PUBLISHED") return recoverPublished(ctx);
    if (code !== "FINISHED") return { status: "processing", remoteId: null, checkAfterSec: 30 };

    if (ctx.state.finalCallStartedAt) return recoverPublished(ctx);
    await ctx.saveState({ finalCallStartedAt: new Date().toISOString() });
    let pub;
    try {
      pub = await platformFetch(`${G()}/me/media_publish`, {
        label: "Instagram publish",
        method: "POST",
        body: form({ creation_id: containerId, access_token: token }),
        classify,
      });
    } catch (err) {
      if (err instanceof PublishError && err.kind === "TRANSIENT") return recoverPublished(ctx);
      await ctx.saveState({ finalCallStartedAt: null });
      throw err;
    }
    return finalize(ctx, pub.data.id);
  },

  async fetchMetrics({ accessToken, remoteId }) {
    const r = await platformFetch(`${G()}/${remoteId}?fields=like_count,comments_count&access_token=${encodeURIComponent(accessToken)}`, {
      label: "Instagram metrics",
      classify,
    });
    return { views: null, likes: r.data.like_count ?? null, comments: r.data.comments_count ?? null, shares: null };
  },
};

async function finalize(ctx: PublishContext, mediaId: string) {
  const info = await platformFetch(`${G()}/${mediaId}?fields=permalink&access_token=${encodeURIComponent(ctx.account.accessToken)}`, {
    label: "Instagram permalink",
    classify,
  }).catch(() => null);
  const url = info?.data?.permalink ?? null;
  await ctx.saveState({ igMediaId: mediaId, igPermalink: url, finalCallStartedAt: null });
  return { status: "published" as const, remoteId: mediaId, url };
}

/** media_publish outcome unknown: the container's status tells us whether it was published. */
async function recoverPublished(ctx: PublishContext) {
  const token = ctx.account.accessToken;
  const st = await platformFetch(`${G()}/${ctx.state.igContainerId}?fields=status_code&access_token=${encodeURIComponent(token)}`, {
    label: "Instagram container status",
    classify,
  });
  if (st.data.status_code === "PUBLISHED") {
    const recent = await platformFetch(`${G()}/me/media?fields=id,caption,timestamp&limit=10&access_token=${encodeURIComponent(token)}`, {
      label: "Instagram recent media",
      classify,
    });
    const caption = composeBody("INSTAGRAM", ctx.post);
    const match = (recent.data.data ?? []).find((m: any) => (m.caption ?? "") === caption);
    if (match) return finalize(ctx, match.id);
    throw new PublishError("UNKNOWN_OUTCOME", "Instagram reports the reel as published but it could not be matched; please check your profile");
  }
  if (st.data.status_code === "FINISHED") {
    // Not published: safe to try media_publish again.
    await ctx.saveState({ finalCallStartedAt: null });
    return { status: "processing" as const, remoteId: null, checkAfterSec: 15 };
  }
  throw new PublishError("UNKNOWN_OUTCOME", `Instagram container is in state ${st.data.status_code}; please check your profile`);
}

