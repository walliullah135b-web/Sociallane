# SocialLane for Mac

SocialLane runs entirely on your Mac (Apple silicon, macOS 12 or later). There is no server, no
website, no account with us, and nothing to pay for. The app keeps its own database, web
interface and publishing worker on your Mac, reachable only from your Mac (`127.0.0.1`).

## Install

1. Download `SocialLane-<version>-mac-arm64.dmg` from the repository's **Releases** page on GitHub.
2. Open the `.dmg` and drag **SocialLane** into **Applications**.
3. Open SocialLane from Applications or Launchpad.

**The first time only**, macOS blocks it. SocialLane is not signed with a paid Apple
Developer ID ($99/year), so macOS can't verify who made it:

- **macOS 15 (Sequoia) and later:** you'll see *"SocialLane" Not Opened*. Click **Done**, open
  **System Settings → Privacy & Security**, scroll down to *"SocialLane" was blocked…* and click
  **Open Anyway**, then confirm with your password.
- **macOS 12–14:** right-click (or Control-click) SocialLane in Applications, choose **Open**,
  then click **Open** in the dialog.

After that it opens normally with a double-click, like any app.

The app takes about 700 MB in Applications. Your data is kept separately (see below).

## First run

SocialLane creates its database, then asks you to create **your account**, the only one this
app will ever have. No email confirmation is needed. Then:

- **Settings** (SocialLane menu → Settings…, or ⌘,): add your platform developer apps (below),
  optional AI and email.
- **Connected accounts** in the app: connect each platform. Sign-in opens in your normal
  browser (Google, TikTok and others don't allow sign-in inside apps). When the browser says
  *Done*, switch back to SocialLane; the account appears.

## Opening and closing

- Opening SocialLane starts everything it needs. The first start takes up to a minute; later
  starts take a few seconds.
- Closing the window (or ⌘Q) stops everything safely: the worker finishes its current upload
  step, then the web server and database shut down.
- If posts are due in the next 24 hours and background publishing is off, SocialLane asks
  before quitting.

## Background publishing

Turn it on in **SocialLane menu → Background Publishing** (or in Settings). SocialLane then:

- starts when you log in to your Mac, and keeps publishing with the window closed;
- shows up in **System Settings → General → Login Items** as SocialLane (switching it off there
  stops background publishing);
- is restarted by macOS automatically if it ever crashes;
- keeps the Mac from idle-sleeping only while a post is due or publishing.

> **Nothing is published while your Mac is asleep, shut down, or its lid is closed** (unless
> an external display is attached). Posts that came due while it slept are published when it
> wakes, if they are less than 12 hours late (changeable in Settings). Later than that,
> SocialLane holds them and asks you to reschedule rather than posting at an unexpected time.
> For reliable timing, keep the Mac on power and awake when posts are due; you can let the
> display sleep.

Turning background publishing off removes the login item; SocialLane then runs only while its
window is open.

## Your data

Everything personal stays on this Mac, in `~/Library/Application Support/SocialLane`
(SocialLane menu → Open Data Folder):

| What | Where | Protection |
|---|---|---|
| Database (posts, schedules, accounts, history, analytics) | `db/` | readable only by your macOS user |
| Videos | `videos/` | readable only by your macOS user |
| Platform tokens | in the database | encrypted (AES-256-GCM) |
| Your settings (app keys, AI keys, SMTP) | `settings.enc` | encrypted |
| Encryption keys and database password | macOS **Keychain**, item "SocialLane" | Keychain |
| Backups | `backups/` | readable only by your macOS user |
| Logs (no secrets) | `logs/` | |

Nothing is uploaded anywhere except the videos you publish, to the platforms you choose. The
web interface and database listen on `127.0.0.1` only: other computers on your network can't
reach them.

Videos are deleted automatically 30 days after all their posts are done (changeable), and
uploads are refused when less than 10 GB of disk space would be left.

## Backups

- Automatic: once a day when SocialLane starts (the last 7 are kept), and before every update.
- Manual: **SocialLane menu → Back Up Now**. **Restore a Backup…** puts everything back as it
  was; your current state is saved first, so a restore can be undone.
- Backups hold the database and settings, **not videos** and **not the encryption keys** (those
  stay in your Keychain). To move to a new Mac, use Apple's Migration Assistant, which copies
  both your Keychain and `~/Library/Application Support/SocialLane`. A Time Machine backup of
  your Mac also covers everything.

## Updates

SocialLane only goes online to check for updates when you choose **SocialLane menu → Check for
Updates…**. It then:

1. downloads the new version from this repository's GitHub Releases and verifies its checksum;
2. backs up your database and settings;
3. installs the new version, keeping the old one for rollback;
4. restarts, and applies any database changes.

If the new version fails to start, SocialLane puts the previous version back and restores the
backup by itself. After a successful update you can still go back with **SocialLane menu → Go
Back to Version …** (this restores the pre-update backup, so changes made since are undone).
Videos, Keychain keys and connected accounts are never touched by updates.

If the repository is made private, the update check can't see the releases. Download new
versions manually from GitHub instead; your data is kept because it lives outside the app.

## Forgot your password

SocialLane menu → Settings… → Password. This works because only someone using your macOS
account can open SocialLane's settings.

## Platform setup

Each platform requires a developer app that **you** register. All are free to register.
Put these redirect URLs into each platform's developer console exactly as shown (Settings
shows them too):

| Platform | Redirect URL | Notes |
|---|---|---|
| YouTube | `http://127.0.0.1:47823/api/oauth/youtube/callback` | Create an OAuth client of type **Desktop app**; enable YouTube Data API v3. Publish the consent screen to **In production** (Google shows an "unverified app" warning you can accept for your own account); in "Testing", sign-in expires every 7 days. Free quota allows about 6 uploads a day. |
| TikTok | `http://127.0.0.1:47823/api/oauth/tiktok/callback` | Register the app for **Desktop**; add Login Kit and Content Posting API. Until TikTok audits your app, posts can only be private (SELF_ONLY). |
| Facebook Pages | `http://127.0.0.1:47823/api/oauth/facebook/callback` | Meta Business app with Facebook Login for Business. Can stay in Development mode for your own Pages. |
| Instagram | `http://127.0.0.1:47823/api/oauth/instagram/callback` | Professional (Business/Creator) account linked to a Facebook Page; same Meta app. |
| X | `http://127.0.0.1:47823/api/oauth/x/callback` | X bills per API post. SocialLane never uses the paid API unless you tick the box in Settings; otherwise use the free **Share on X** button. |

Not yet verified with real credentials: whether Meta accepts a `127.0.0.1` redirect for
your app. If Meta rejects it, tell us; the fix is to use `localhost` for Meta only.

## Costs

SocialLane itself, its database, updates and backups cost nothing. Things that **can** cost
money, all off unless you turn them on:

- **X API** posting (pay-per-use, billed by X to your developer account);
- **paid AI APIs** (OpenAI, Anthropic, Gemini beyond its free tier). The free option is
  [Ollama](https://ollama.com) running on your Mac;
- **email**, only if your provider charges (a Gmail app password is free).

YouTube, TikTok, Facebook and Instagram APIs are free within their quotas.

## Uninstall

1. Turn off Background Publishing, then quit SocialLane.
2. Drag SocialLane from Applications to the Trash.
3. To delete your data too: delete `~/Library/Application Support/SocialLane`, and the
   "SocialLane" item in Keychain Access.

## What has been tested, and how

On GitHub's Apple silicon Macs, every change runs `tests/desktop/mac-test.sh` and
`tests/desktop/mac-update-test.sh` against the built app:

- clean install, first launch, account setup, single-account rule;
- localhost-only ports, Keychain secrets, private data folder;
- video upload and processing with the bundled ffmpeg;
- quit (everything stops) and relaunch (data kept);
- background publishing, crash recovery by macOS, start at login (by reloading the
  LaunchAgent, which is what macOS does at login), turning it off;
- backup and restore;
- update with backup, and automatic rollback of a broken update.

These tests use **simulated** data only and never contact a social platform. Publishing logic
is tested against simulated platform APIs in `tests/integration`. **No platform integration has
been tested with real credentials yet**, and a real Mac restart and the first-launch
security prompt can only be checked on your Mac.
