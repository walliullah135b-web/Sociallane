# SocialLane

Upload a video once, get honest AI-written titles and captions from the footage itself, and schedule it to **YouTube, Facebook Pages, Instagram (Reels), TikTok and X** through their **official APIs and OAuth**, with a persistent, crash-safe publishing queue.

- **Official integrations only.** Every platform uses its own OAuth flow and publishing API. No scraping, browser automation or password sharing. A platform you haven't configured stays disabled: nothing is faked.
- **Confirm-before-published.** A post is marked *Published* only after the platform confirms it (with its post ID/URL). Ambiguous outcomes are flagged and never retried blindly.
- **Durable queue.** The queue lives in PostgreSQL. A separate worker claims posts with `FOR UPDATE SKIP LOCKED` plus leases and checkpoints each upload step, so restarts and crashes neither lose nor duplicate posts. No browser timers.
- **You stay in control.** AI text is never published without your approval. Choose manual (per post) or batch approval (e.g. a month of posts at once).
- **Account safety.** Per-account daily/weekly limits and minimum gaps, platform ceilings, duplicate detection, frequency warnings, automatic pause after repeated failures, and reconnect prompts for expired or revoked tokens.
- **Security.** argon2id passwords, AES-256-GCM-encrypted platform tokens, http-only `__Host-` session cookies, CSRF origin checks, nonce-based CSP, rate limiting, audit log, strict per-user data isolation.

## SocialLane for Mac

The recommended way to use SocialLane: a normal Mac app (Apple silicon) that runs everything
on your own Mac, with no server, no website and no costs. Download it from this repository's
Releases, drag it to Applications, and open it. See **[docs/MAC_APP.md](docs/MAC_APP.md)**.

Building it yourself: `npm ci && npm --prefix desktop ci && npm run build && npm run desktop:pack`
on a Mac. GitHub Actions (`.github/workflows/mac.yml`) builds and tests it on every push.

## Features

| Area | What you get |
|---|---|
| Accounts | Register, login/logout, email verification, password reset, sessions (idle + absolute timeout), lockout after repeated failures, profile & settings, data export, account deletion |
| Videos | Drag-and-drop multi-file upload in resumable 32 MB chunks, disk-space guard, quotas and automatic retention, server-side validation with ffprobe (real container/codec, duration, resolution, aspect), thumbnails, preview with streaming, rename, replace, delete, folders, search/filter/sort, bulk select |
| AI | 5 titles, 3 captions, hashtags, description and per-platform texts from frames of the actual video, using a free local open-weights model (Ollama) or, optionally, a hosted provider with your own key (OpenAI-compatible, Anthropic Claude, Google Gemini). Off by default; everything works without it. Regenerate, edit, save a preferred version. Anti-clickbait prompt and output cleanup |
| Scheduling | Per-platform date/time in your timezone (default Asia/Karachi), stored as UTC. Edit, reschedule, cancel, pause/resume, drafts, templates, bulk scheduler for a month or more |
| Calendar | Month / week / day views, drag-and-drop rescheduling, platform and status filters, conflict highlighting, mobile layout |
| Platform options | YouTube visibility/audience/category/tags/thumbnail/synthetic media; TikTok creator info, privacy (no default), interaction toggles, commercial disclosure, music consent; Instagram Reels feed sharing; Facebook Pages; X (paid API, opt-in) or free manual sharing via X's own compose window |
| Queue | Draft → Awaiting approval → Scheduled → Processing → Publishing → Published / Failed / Cancelled / Paused. Exponential backoff with jitter, attempt limits, permanent-error detection, idempotency, logs, manual retry/cancel |
| Notifications | In-app bell and page, optional email for important events |
| Analytics | Publishing history and platform-reported metrics only (views/likes/comments/shares where the API provides them). Nothing is estimated |
| Admin | Aggregate health only (users, post statuses, failures, worker heartbeats). Admins can't read others' content |

## Quick start (local)

Requirements: Node.js 20.11+ (22 recommended), PostgreSQL 14+, ffmpeg/ffprobe on PATH.

```bash
git clone <your-repo-url> sociallane && cd sociallane
npm install
cp .env.example .env
# fill SESSION_SECRET, TOKEN_ENCRYPTION_KEY, CRON_SECRET:  openssl rand -base64 32
npx prisma migrate deploy
npm run dev            # web app on http://localhost:3000
npm run worker         # in a second terminal: the publishing/processing worker
```

With `SMTP_URL` empty, verification and reset emails are printed in the web server's log. The first account registered (or any email in `ADMIN_EMAILS`) becomes an admin.

To connect platforms, create developer apps and add their keys: see **[docs/OAUTH_SETUP.md](docs/OAUTH_SETUP.md)**.

## Deploying on a server instead (optional)

SocialLane is designed to run **entirely free**, on one Oracle Cloud *Always Free* VM:
- website, 24/7 publishing worker, Postgres, video storage and HTTPS all on the VM;
- code on GitHub, DNS on Cloudflare's free plan or a free DuckDNS subdomain;
- optional free local AI.

```bash
sudo git clone <your-repo-url> /opt/sociallane && cd /opt/sociallane
sudo bash deploy/setup-vm.sh your.domain.example you@example.com
```

- **[docs/FREE_ARCHITECTURE.md](docs/FREE_ARCHITECTURE.md):** the $0 design, exact free-tier limits, storage/bandwidth, capacity, risks, and what to do if Oracle reclaims the server.
- **[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md):** step-by-step setup, backups, monitoring.
- **[docs/COSTS.md](docs/COSTS.md):** what's free, and the opt-in services that would cost money. All of them are off by default, including X's paid API.

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): components, data model, publishing state machine
- [docs/WORKER.md](docs/WORKER.md): queue, retries, leases, crash recovery, running the worker
- [docs/PLATFORMS.md](docs/PLATFORMS.md): per-platform requirements, limits, app review
- [docs/OAUTH_SETUP.md](docs/OAUTH_SETUP.md): creating developer apps and redirect URIs
- [docs/FREE_ARCHITECTURE.md](docs/FREE_ARCHITECTURE.md): the $0 single-VM architecture, limits and risks
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md): setting up the free VM, backups, monitoring
- [docs/SECURITY.md](docs/SECURITY.md): threat model and controls
- [docs/API.md](docs/API.md): HTTP API reference
- [docs/COSTS.md](docs/COSTS.md): what it costs to run

## Tests

```bash
npm run typecheck
npm test                         # unit + integration (needs Postgres; uses database sociallane_test)
npm run build && npm run start & npm run worker &
SERVER_LOG=<web log file> npm run test:e2e   # end-to-end smoke & security test with a real browser
```

What's covered: timezone conversion (Karachi, New York, DST), token encryption, PKCE, platform adapters against mocked official APIs (resumable/chunked uploads, status polling, error classification), the publishing engine (never publish unapproved posts, confirmation before *Published*, backoff and max attempts, permanent vs. transient errors, auth failures → reconnect, unknown outcomes need manual confirmation, platform independence, concurrent workers with exactly-once publishing, crash recovery via lease expiry and checkpoints, missed-slot handling, pacing), duplicate protection (service + database index), conflict and limit checks, manual vs. batch approval, re-approval after edits, user isolation, the real upload → ffprobe → thumbnail pipeline (including fake files), CSRF, cookie flags, security headers, session revocation, rate limiting, and the UI on desktop and mobile.

What can't be tested without real accounts: live publishing to each platform. That needs your developer apps, and for most platforms an app review (see [docs/PLATFORMS.md](docs/PLATFORMS.md)).

## License

MIT
