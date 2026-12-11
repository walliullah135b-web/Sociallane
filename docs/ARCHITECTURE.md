# Architecture

```
 Browser ──HTTPS──▶ Next.js app (web) ──────────────▶ PostgreSQL
    │                 │  pages + /api routes            ▲  users, sessions, videos, posts (= the queue),
    │                 │  auth, validation, CSRF         │  jobs, logs, metrics, notifications, audit
    │ presigned PUT   │                                 │
    ▼                 ▼                                 │
 Object storage ◀── worker (separate process) ─────────┘
 (VM disk / S3)       │  claims due posts and jobs with FOR UPDATE SKIP LOCKED
                      │  probes uploads with ffprobe, extracts frames/thumbnails
                      │  calls the AI provider, publishes via platform adapters
                      ▼
       YouTube Data API · Meta Graph API (Pages, Instagram) · TikTok Content Posting API · X API v2
```

- **Web** (`src/app`): Next.js App Router. Pages are React client views over a JSON API in `src/app/api`. Every API handler goes through `handler()` (`src/lib/http.ts`), which enforces the CSRF origin check, converts errors to safe JSON, and never leaks stack traces.
- **Worker** (`src/worker`): an always-on Node process (`npm run worker`, or `dist/worker.mjs` in production). It ticks every `WORKER_POLL_MS` (15 s by default) and runs the publishing pass, background jobs (video probing, AI analysis), approval reminders, account health checks, metrics refresh and cleanup. Several workers can run at once.
- **Storage** (`src/lib/storage`): local disk (default; the $0 single-VM setup) or S3-compatible. With local disk, browsers upload in resumable chunks (32 MB by default) that the app joins on completion; uploads are refused when free disk would fall below a reserve, and files are deleted `VIDEO_RETENTION_DAYS` after their last post finished. With S3, browsers upload directly using short-lived presigned URLs. Platforms that pull files (Instagram, Facebook) get a short-lived signed URL; platforms that take uploads (YouTube, TikTok, X) receive byte ranges streamed by the worker.
- **Platform adapters** (`src/lib/platforms`): one module per platform implementing the same interface (OAuth URLs, token exchange/refresh, `publish`, `checkStatus`, `metrics`, `revoke`). Each classifies errors as `TRANSIENT`, `RATE_LIMIT`, `AUTH`, `PERMANENT` or `UNKNOWN_OUTCOME`. Adapters are independent: an outage or revoked token on one platform never affects posts to the others.
- **AI** (`src/lib/ai`): provider chosen by `AI_PROVIDER`, off by default. *ollama* sends a few small frames to a free local open-weights vision model on the same server; *openai* does the same against any OpenAI-compatible endpoint. *anthropic* sends `AI_FRAME_COUNT` evenly spaced frames to Claude (default model `claude-opus-5-5`) with a JSON schema for structured output; *gemini* uploads the video to the Gemini Files API so the model sees motion and audio. Output is normalised: duplicates removed, spammy/generic hashtags dropped, counts enforced. The system prompt forbids clickbait and claims that aren't visible in the video.

## Data model (main tables)

| Table | Purpose |
|---|---|
| `User` | Account, argon2id hash, timezone (default Asia/Karachi), approval mode, publishing pause, default limits |
| `Session` | SHA-256 hash of the session token, idle and absolute expiry |
| `EmailToken` | Hashed single-use verification / reset tokens |
| `SocialAccount` | Connected platform account: AES-256-GCM-encrypted access/refresh tokens, scopes, status, per-account limits |
| `OAuthState` | Hashed OAuth `state` bound to user + platform, encrypted PKCE verifier, 10-minute expiry |
| `Video` | File metadata from ffprobe, SHA-256 of the content, processing/AI status, preferred texts, soft-delete |
| `AiSuggestion` | Each generation (kept so you can compare versions) |
| `Post` | One video → one account at one time. **This table is the publishing queue** |
| `PublishLog` | Append-only log per post |
| `MetricSnapshot` | Platform-reported metrics (`source = "platform"`) |
| `Job` | Generic background jobs (probe, analyze) with dedupe keys and leases |
| `Notification`, `ScheduleTemplate`, `AuditLog`, `RateLimitBucket`, `WorkerHeartbeat` | As named |

All timestamps are stored in UTC. Users enter and see times in their own timezone; conversion uses IANA zones (luxon), so DST is handled.

A partial unique index, `Post_one_live_per_video_account`, makes it impossible at the database level to have two live (not cancelled/failed) posts of the same video to the same account.

## Post lifecycle

```
DRAFT ──submit──▶ AWAITING_APPROVAL ──approve──▶ SCHEDULED ──due──▶ PROCESSING ──▶ PUBLISHING ──confirmed──▶ PUBLISHED
  │                    │                           │  ▲                 │              │
  └─────── cancel ─────┴────────▶ CANCELLED ◀───────┤  └── retry/backoff ┴──────────────┤
                                                   │                                  ▼
                       PAUSED ◀── pause / account paused / reauth needed / missed slot   FAILED (permanent, attempts exhausted, unknown outcome)
```

- Only `SCHEDULED` posts with `approvedAt` set are ever claimed. Editing the text or settings of an approved post clears the approval.
- `PROCESSING`: preflight checks (approval, workspace and account state, video ready, platform specs, content rules, duplicate content hash, pacing limits) and token refresh.
- `PUBLISHING`: the adapter uploads and creates the post, saving checkpoints (upload session URL, container/publish IDs, media IDs) in `remoteState` after each step.
- `PUBLISHED` is set only from a platform response that confirms the post and gives its ID.

See [WORKER.md](WORKER.md) for retries, leases and crash recovery.
