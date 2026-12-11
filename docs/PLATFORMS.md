# Platform requirements and limits

SocialLane uses only official APIs. Each platform has its own developer program, review process and limits. **Until your developer app is approved, some platforms will only let you (and listed testers) connect, or will force posts to be private.** SocialLane reports what the platform actually did and never claims a post went out publicly when it didn't.

Figures below were checked in December 2026. Platforms change them, so check the linked docs before relying on them.

## YouTube (YouTube Data API v3)

- **Auth:** Google OAuth 2.0 with PKCE and offline access. Scopes `youtube.upload` and `youtube.readonly`.
- **Verification:** `youtube.upload` is a *sensitive* scope. Until Google verifies your OAuth consent screen, only test users you list (up to 100) can connect, and they see an "unverified app" warning.
- **Private-only uploads:** YouTube may lock videos uploaded by projects that haven't completed the YouTube API Services audit to *private*. SocialLane reads back the privacy status YouTube applied and tells you if it differs from what you chose.
- **Quota:** each project has a daily quota. Video uploads currently have their own bucket of roughly 100 uploads/day per project, shared by **all users of your installation**. You can request more through Google's audit/quota form.
- **Content:** "made for kids" must be answered for every video (COPPA). Custom thumbnails need a verified channel. Videos over 15 minutes need a phone-verified channel.
- **Shorts:** vertical videos up to 3 minutes are classified as Shorts by YouTube automatically. There is no separate API.
- Docs: https://developers.google.com/youtube/v3/guides/uploading_a_video · https://developers.google.com/youtube/v3/determine_quota_cost

## Facebook (Meta Graph API, Pages)

- **Auth:** Facebook Login for Business. Permissions `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`. SocialLane stores page access tokens for the Pages you choose.
- **Review:** these permissions work for app admins, developers and testers right away. Everyone else needs **App Review** with a screencast, plus **Business Verification**.
- **Pages only:** publishing to personal profiles isn't possible through the API.
- **Upload:** SocialLane gives Meta a short-lived signed URL to fetch the file (`file_url`), then polls processing status.
- **Graph API version:** `META_GRAPH_VERSION` (default `v26.0`). Meta retires versions about 2 years after release.
- Docs: https://developers.facebook.com/docs/video-api/guides/publishing · https://developers.facebook.com/docs/graph-api/changelog

## Instagram (Instagram API with Instagram Login)

- **Accounts:** Instagram **professional** accounts (Business or Creator) only.
- **Auth:** Instagram Login, scopes `instagram_business_basic` and `instagram_business_content_publish`. Short-lived tokens are exchanged for 60-day long-lived tokens, which the worker refreshes automatically.
- **Review:** App Review is needed before non-tester accounts can connect.
- **Publishing:** videos are published as **Reels** (container → wait for `FINISHED` → `media_publish`). Instagram fetches the file from a signed URL.
- **Limit:** 100 API-published posts per account per rolling 24 hours. SocialLane checks `content_publishing_limit` before every post.
- **Specs:** MP4/MOV, H.264/HEVC, 3 s – 15 min, ≤ 300 MB, 9:16 recommended.
- Docs: https://developers.facebook.com/docs/instagram-platform/content-publishing

## TikTok (Content Posting API, Direct Post)

- **Auth:** Login Kit, scopes `user.info.basic`, `video.publish` (optionally `video.list` for metrics: set `TIKTOK_ENABLE_VIDEO_LIST=true` after it's approved).
- **Audit:** until TikTok audits your app, **all posts are forced to private (`SELF_ONLY`)** and at most 5 users can post per 24 hours. After the audit, posts can be public.
- **Required UX (enforced by SocialLane):** show the creator's nickname; let them choose privacy from the options TikTok returns, with no default; interaction toggles disabled where the creator has them off; commercial content disclosure (Your brand / Branded content) with the right labels; the Music Usage Confirmation (and Branded Content Policy when relevant). Branded content can't be private.
- **Limits:** about 15 API posts per creator per day (shared by all apps), and maximum duration per creator (`max_video_post_duration_sec`).
- **Upload:** `FILE_UPLOAD` with chunks (up to 64 MB in one chunk, otherwise 10 MB chunks), then status polling until `PUBLISH_COMPLETE`.
- Docs: https://developers.tiktok.com/doc/content-posting-api-get-started · https://developers.tiktok.com/doc/content-sharing-guidelines

## X (X API v2): off by default because it is paid

- **Default:** disabled. X's API has no free tier for new developers, so SocialLane won't use it unless the administrator sets `X_ENABLE_PAID_API=true` **and** adds `X_CLIENT_ID`/`X_CLIENT_SECRET`.
- **Free alternative:** "Share on X manually" on each video page. It downloads the video and opens X's official compose window ([Web Intent](https://developer.x.com/en/docs/x-for-websites/tweet-button/guides/web-intent)) with your text filled in. You attach the video and post. SocialLane doesn't automate X's website and can't confirm or track these posts.

- **Auth:** OAuth 2.0 with PKCE, confidential client. Scopes `tweet.read tweet.write users.read media.write offline.access`. Refresh tokens rotate on every refresh. SocialLane stores the new one atomically.
- **Cost:** the X API is **pay-per-use**. The developer account owner buys credits and each post is charged (about **$0.015 per post** at the time of writing; posts with links cost more). There's effectively no free tier for new developers. Reading metrics also costs credits, so SocialLane fetches X metrics only when you click refresh.
- **Media upload:** v2 chunked upload (`/2/media/upload/initialize`, `/append`, `/finalize`, then status polling).
- **Limits:** standard accounts can post videos up to 140 s and 512 MB (MP4/MOV, ≤ 1920×1200). Longer videos need X Premium.
- Docs: https://docs.x.com/x-api/media/quickstart/media-upload-chunked · https://docs.x.com/x-api/getting-started/pricing

## SocialLane's own safety defaults

| Limit | Default | Configurable |
|---|---|---|
| Posts per account per day | 3 | yes: Settings (default) and per account, 1–50 |
| Posts per account per week | 14 | yes, 1–300 |
| Minimum gap between posts on an account | 120 min | yes, 5–1440 min |
| Platform ceiling per 24 h (can't be raised) | Instagram 100, X 100, YouTube 50, Facebook 30, TikTok 15 | no |
| Consecutive failures before an account is paused | 3 | no |

Warnings (not blocks) are shown for: identical text across platforms at the same moment, text very similar to a recent post on the account, posts less than an hour apart, clickbait phrasing, all-caps, and excessive hashtags. Engagement bait ("like if…", "follow for…") is blocked.
