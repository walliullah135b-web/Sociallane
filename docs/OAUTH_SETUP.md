# Setting up platform developer apps

You create **one developer app per platform for your installation**. Your users then connect their own accounts through it. The app secrets go into your server's environment variables (never into the repository, never into frontend code).

All callback URLs follow one pattern, where `APP_URL` is your public URL (e.g. `https://sociallane.onrender.com`):

```
${APP_URL}/api/oauth/youtube/callback
${APP_URL}/api/oauth/facebook/callback
${APP_URL}/api/oauth/instagram/callback
${APP_URL}/api/oauth/tiktok/callback
${APP_URL}/api/oauth/x/callback
```

The redirect URI must match exactly (scheme, host, path, no trailing slash). Most platforms require HTTPS. Platforms also ask for these public pages, which SocialLane provides:

- Privacy policy: `${APP_URL}/privacy`
- Terms of service: `${APP_URL}/terms`
- Data deletion instructions: `${APP_URL}/data-deletion`

Before submitting for review, edit those pages (`src/app/(public)/…`) to include your name or company and a contact email.

After setting the variables, restart the service. The platform's **Connect** button on *Connected Accounts* becomes active. Until then it shows "Not set up on this server".

---

## YouTube (Google Cloud)

1. Go to https://console.cloud.google.com/, create a project, and enable **YouTube Data API v3** (APIs & Services → Library).
2. **OAuth consent screen** (Google Auth Platform): user type *External*. Add app name, support email, the privacy policy and terms URLs, and your domain under authorised domains.
3. Under scopes, add `https://www.googleapis.com/auth/youtube.upload` and `https://www.googleapis.com/auth/youtube.readonly`.
4. While the app is in *Testing*, add the Google accounts that may connect under **Test users** (max 100).
5. **Credentials → Create credentials → OAuth client ID → Web application.** Authorised redirect URI: `${APP_URL}/api/oauth/youtube/callback`.
6. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
7. To open it to everyone: *Publish app*, then complete Google's **verification** for the sensitive `youtube.upload` scope (a demo video and justification are needed). To lift the private-only restriction and raise quota, submit the **YouTube API Services audit** form.

## Facebook Pages (Meta)

1. Go to https://developers.facebook.com/apps → **Create app** → use case *Manage everything on your Page* (Business app type).
2. Add the **Facebook Login for Business** product. Under its settings, set *Valid OAuth Redirect URIs* to `${APP_URL}/api/oauth/facebook/callback`. Turn on *Enforce HTTPS* and *Use Strict Mode for redirect URIs*.
3. In App Settings → Basic: add the privacy policy URL, terms URL, data deletion instructions URL, app icon and category.
4. Set `META_APP_ID` and `META_APP_SECRET` (App Settings → Basic).
5. Development mode: app admins/developers/testers can connect Pages they manage immediately.
6. Going live: request **Advanced Access** for `pages_show_list`, `pages_read_engagement`, `pages_manage_posts` through **App Review**, complete **Business Verification**, then switch the app to *Live*.

## Instagram (Meta: Instagram API with Instagram Login)

1. In the same or a separate Meta app, add the **Instagram** product → *API setup with Instagram login*.
2. Under *Business login settings*, set the OAuth redirect URI to `${APP_URL}/api/oauth/instagram/callback`.
3. Copy the **Instagram app ID** and **Instagram app secret** (not the Facebook app ID) into `INSTAGRAM_APP_ID` and `INSTAGRAM_APP_SECRET`.
4. Add your Instagram professional account as an *Instagram tester* (App roles) and accept the invitation in Instagram (Settings → Website permissions → Apps and websites → Tester invites).
5. Going live: App Review for `instagram_business_basic` and `instagram_business_content_publish`, then set the app to *Live*.
6. Storage must be reachable by Meta over HTTPS (R2/S3 presigned URLs are). A local-disk installation must be on a public HTTPS URL.

## TikTok

1. Go to https://developers.tiktok.com/ → *Manage apps* → **Connect an app**. Fill in the app name, icon, description, category, terms and privacy URLs, and the platform *Web* with your website URL.
2. Add products **Login Kit** and **Content Posting API**. In Content Posting API, enable **Direct Post**.
3. Login Kit → Redirect URI: `${APP_URL}/api/oauth/tiktok/callback`.
4. Scopes: `user.info.basic`, `video.publish` (and optionally `video.list`).
5. Verify domain ownership if asked (URL properties) for the domain you use.
6. Set `TIKTOK_CLIENT_KEY` and `TIKTOK_CLIENT_SECRET`. Submit the app for review.
7. Before the **Direct Post audit**, every post is private and at most 5 users per day can post. Apply for the audit from the Content Posting API page with a demo of the posting UI. SocialLane's composer already implements TikTok's required UX.

## X

1. Sign up at https://console.x.com/ (X developer console), create a **Project** and an **App**.
2. User authentication settings: **OAuth 2.0** on; type **Web App, Automated App or Bot** (confidential client); app permissions **Read and write**.
3. Callback URI: `${APP_URL}/api/oauth/x/callback`. Website URL: your `APP_URL`.
4. Copy the **OAuth 2.0 Client ID and Client Secret** into `X_CLIENT_ID` and `X_CLIENT_SECRET`.
5. **Buy credits:** X bills per API call. Publishing fails with a payment error if the balance is empty, and SocialLane marks those posts failed with X's message.

---

## Checking a connection

After connecting, the account appears under *Connected Accounts* with status **Active**. If a platform later revokes access (password change, permission removed, token expired), the next publish attempt or the hourly health check marks it **Reconnect needed**, pauses its posts, and notifies you. Click *Reconnect* and the posts can be resumed.
