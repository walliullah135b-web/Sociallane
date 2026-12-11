# HTTP API

The web UI is built entirely on this JSON API, served under `/api`.

**Authentication:** the session cookie set by `/api/auth/login`. All mutating requests (POST/PUT/PATCH/DELETE) must send an `Origin` header that matches the app (browsers do this automatically). Requests from other origins get `403`.

**Errors:** `{"error": {"code": "...", "message": "...", "details"?: ...}}` with status 400 (validation), 401 (not signed in), 403 (forbidden, unverified email or CSRF), 404 (not found or not yours), 409 (conflict, e.g. a post is being published), 429 (rate limited, with `Retry-After`), 500.

Times: request fields `date` (`YYYY-MM-DD`) and `time` (`HH:mm`) are in the **user's timezone**; responses use ISO-8601 UTC timestamps.

## Auth
| Method & path | Body | Notes |
|---|---|---|
| `POST /api/auth/register` | `{name, email, password, timezone?}` | Always `{ok:true}`. A new account also returns `user` and sets the session |
| `POST /api/auth/login` | `{email, password}` | Sets the session cookie |
| `POST /api/auth/logout` | | |
| `GET /api/auth/verify?token=` | | Link from the email; redirects |
| `POST /api/auth/resend-verification` | | 3/hour |
| `POST /api/auth/forgot` | `{email}` | Always `{ok:true}` |
| `POST /api/auth/reset` | `{token, password}` | Signs out all sessions |

## Me
| | | |
|---|---|---|
| `GET /api/me` | | Current user |
| `PATCH /api/me` | `{name?, timezone?, approvalMode?: "MANUAL"\|"BATCH", emailNotifications?, defaultDailyLimit?, defaultWeeklyLimit?, defaultMinInterval?}` | |
| `DELETE /api/me` | `{password}` | Deletes the account and all data |
| `POST /api/me/password` | `{current, next}` | |
| `GET /api/me/export` | | JSON download |

## Videos
| | | |
|---|---|---|
| `GET /api/videos?q&folderId&status&platform&sort&page&limit` | | `{items, total, page}` |
| `POST /api/videos` | `{filename, size, contentType, folderId?}` | `{videoId, plan}`. `plan` is `{mode:"single", url, headers}` or `{mode:"multipart", uploadId, partSize, parts:[{partNumber,url}]}` |
| `PUT <plan.url>` | file bytes | Directly to storage (or `/api/videos/:id/upload` with local storage) |
| `POST /api/videos/:id/complete` | `{parts?: [{partNumber, etag}]}` | Starts processing |
| `GET /api/videos/:id` | | `{video, suggestion, posts}` |
| `PATCH /api/videos/:id` | `{title?, folderId?, preferredTitle?, preferredCaption?, preferredDescription?, preferredHashtags?}` | |
| `DELETE /api/videos/:id` | | Cancels upcoming posts; keeps history |
| `POST /api/videos/:id/replace` | `{filename, size, contentType}` | Same as upload init. Afterwards approved posts need re-approval |
| `GET /api/videos/:id/stream` | | Supports `Range` |
| `GET /api/videos/:id/thumbnail` | | |
| `POST /api/videos/:id/analyze` | `{notes?}` | Queues AI analysis |
| `GET /api/videos/:id/suggestions` | | `{aiStatus, aiError, suggestions}` |
| `GET/POST /api/folders`, `PATCH/DELETE /api/folders/:id` | `{name}` | |

## Posts
| | | |
|---|---|---|
| `GET /api/posts?from&to&status=A,B&platform=X,Y&accountId&videoId&q&sort&page&limit` | | `{items, total, page}` |
| `POST /api/posts` | `{videoId, mode: "draft"\|"submit"\|"approve", aiGenerated?, targets: [{accountId, date, time, title, caption, description, hashtags[], options}]}` | `{created, verdicts, blocked}`. If any verdict has errors (and mode isn't draft), nothing is created |
| `POST /api/posts/check` | same | Dry run: verdicts only |
| `POST /api/posts/bulk` | `{videoIds[], accounts:[{accountId, time, options}], startDate, everyNDays, skipWeekdays[], mode, dryRun}` | One video per posting day. `mode:"approve"` requires batch mode |
| `GET /api/posts/:id`, `PATCH /api/posts/:id` | `{date?, time?, title?, caption?, description?, hashtags?, options?}` | A content change clears approval |
| `DELETE /api/posts/:id` | | Cancel |
| `POST /api/posts/:id/action` | `{action: "approve"\|"pause"\|"resume"\|"retry"\|"cancel", confirmNotPublished?}` | Retrying an unknown outcome needs `confirmNotPublished:true` |
| `POST /api/posts/approve` | `{ids[]}` | More than one ID requires batch mode |
| `GET /api/posts/:id/logs` | | |
| `POST /api/posts/:id/metrics` | | Refresh platform metrics (published posts) |
| `POST /api/publishing` | `{paused: boolean}` | Pause or resume all publishing |
| `GET/POST /api/templates`, `DELETE /api/templates/:id` | | Bulk schedule templates |

**Options per platform** (strict; unknown keys are rejected):
- YouTube: `privacy` (`public`\|`unlisted`\|`private`, required), `madeForKids` (required), `categoryId`, `tags[]`, `notifySubscribers`, `uploadThumbnail`, `containsSyntheticMedia`
- TikTok: `privacyLevel` (required, one of the creator's options), `musicConsent: true` (required), `disableComment`, `disableDuet`, `disableStitch`, `brandedContent`, `yourBrand`, `aiGeneratedContent`
- Instagram: `shareToFeed`

## Accounts
| | | |
|---|---|---|
| `GET /api/accounts` | | `{accounts, platforms:[{platform, configured, requirements}], defaults}` |
| `GET /api/oauth/:platform/start` | | Browser redirect into the platform's OAuth (`youtube`, `facebook`, `instagram`, `tiktok`, `x`) |
| `GET /api/oauth/:platform/callback` | | Redirects to `/accounts?connected=` or `?error=` |
| `PATCH /api/accounts/:id` | `{dailyLimit?, weeklyLimit?, minIntervalMinutes?, status?: "ACTIVE"\|"PAUSED"}` | |
| `DELETE /api/accounts/:id` | | Disconnect (revoke where supported) |
| `GET /api/accounts/:id/creator-info` | | TikTok creator info |

## Other
| | |
|---|---|
| `GET /api/dashboard` | Stats, upcoming posts, activity, monthly overview, worker health |
| `GET /api/analytics?platform&status&page` | History with the latest platform metrics |
| `GET /api/notifications?unread=1`, `POST /api/notifications/read {ids?|all?}` | |
| `GET /api/health` | `{ok, db, worker}`; for uptime monitors |
| `POST /api/cron/tick` | `Authorization: Bearer $CRON_SECRET`; runs one worker tick |
| `GET /api/admin/overview` | Admins only; aggregates |
