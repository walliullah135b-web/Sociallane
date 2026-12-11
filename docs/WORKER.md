# Worker and publishing queue

## Running it

| Environment | Command |
|---|---|
| Development | `npm run worker` (tsx, live TypeScript) |
| Production (Docker) | Included in the default container command `node scripts/start-all.mjs`, which runs migrations, then the web server and worker. Use `node dist/worker.mjs` for a dedicated worker container |
| Without an always-on process | Call `POST /api/cron/tick` with `Authorization: Bearer $CRON_SECRET` every minute from a cron service. Each call runs one tick. This is a fallback: an always-on worker is more punctual |

The worker writes a heartbeat to `WorkerHeartbeat` every tick. The dashboard, queue page and `/api/health` show a warning when no worker has checked in for 5 minutes. Use `/api/health` as your uptime check.

It is safe to run **several workers** (e.g. web+worker container plus extra worker containers). All coordination happens in Postgres.

## Claiming work

```sql
UPDATE "Post" SET "lockedBy" = $worker, "lockedUntil" = now() + interval '15 minutes', ...
WHERE id IN (
  SELECT id FROM "Post"
  WHERE status = 'SCHEDULED' AND "approvedAt" IS NOT NULL
    AND "scheduledAt" <= now() AND ("nextAttemptAt" IS NULL OR "nextAttemptAt" <= now())
    AND ("lockedUntil" IS NULL OR "lockedUntil" < now())
  ORDER BY "scheduledAt" LIMIT $n
  FOR UPDATE SKIP LOCKED)
```

`SKIP LOCKED` means two workers never claim the same post. A 15-minute **lease** is extended by a heartbeat every 2 minutes while the post is being worked on. If a worker crashes or the container is replaced, the lease expires and another worker resumes the post.

## Crash safety and idempotency

Every adapter saves checkpoints in `Post.remoteState` after each external step:

- **YouTube:** the resumable upload session URL. On resume the worker asks YouTube how many bytes it has and continues from there.
- **TikTok:** the `publish_id`, then polls the publish status.
- **Instagram:** the media container ID. After a crash before `media_publish`, it checks whether the container was already published.
- **Facebook:** a `finalCallStartedAt` marker before the call that creates the video.
- **X:** the media ID through initialize/append/finalize/processing, and a marker before creating the post.

If the process dies *during* the single call that creates the post, the worker can't know whether the platform received it. Retrying could create a duplicate, so the post becomes **FAILED with "outcome unknown"**. The user is asked to check the platform and confirm it was *not* published before retrying.

Other safeguards:

- `Post.idempotencyKey` (UUID) is unique per post.
- The database prevents two live posts of the same video to the same account.
- Preflight blocks publishing identical content (same SHA-256) to an account that already has it.

## Retries

| Error kind | Examples | What happens |
|---|---|---|
| `TRANSIENT` | network errors, 5xx, platform "try again" codes | retry with backoff |
| `RATE_LIMIT` | 429, Meta codes 4/17/32/613 | retry after `Retry-After` or backoff |
| `AUTH` | expired/revoked token, missing scope | account → *Reconnect needed*; its posts are paused; the user is notified. No retry |
| `PERMANENT` | invalid video, policy rejection, app not approved | FAILED immediately; never retried automatically |
| `UNKNOWN_OUTCOME` | crash or timeout during the final create call, no confirmation within 6 h | FAILED; manual retry needs explicit confirmation |

Backoff: exponential, 1 minute base, capped at 1 hour, with jitter (each delay is 50–100% of the exponential value). The maximum is `Post.maxAttempts` (5). After 3 consecutive failures, an account is paused automatically so a broken integration can't keep hammering a platform.

## Missed slots and pacing

- If a post is more than `MISSED_GRACE_HOURS` (default 6) late, for example because the worker was down, it is **paused** with an explanation instead of being published at an unexpected time.
- When many posts are due at once (after an outage or after resuming), the worker respects each account's minimum interval and daily limit and spreads them out rather than bursting.

## Other jobs

| Job | Interval |
|---|---|
| Video probing (ffprobe, SHA-256, thumbnail) | on upload |
| AI analysis | on request; per-user daily limit `AI_DAILY_LIMIT_PER_USER` |
| Approval reminders for posts due within 24 h that aren't approved | every 5 min |
| Account health (token refresh: Instagram long-lived tokens are refreshed when <10 days remain) | hourly |
| Cleanup (expired sessions/tokens, abandoned uploads, old jobs and read notifications) | hourly |
| Metrics refresh for published posts (not X, which bills per read) | every 6 h |

## Graceful shutdown

On SIGTERM the worker stops claiming, waits up to 25 s for in-flight work to checkpoint, and exits. Anything unfinished is resumed by the next worker once its lease expires.
