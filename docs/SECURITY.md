# Security

## Secrets

- Passwords: **argon2id** (19 MiB memory, 2 iterations), never logged or returned. Minimum 10 characters with letters and digits.
- Platform OAuth tokens: **AES-256-GCM** with a random IV per value (`v1.iv.tag.ciphertext`), key from `TOKEN_ENCRYPTION_KEY`. They're decrypted only in server memory when a call needs them, and are never sent to the browser or included in exports.
- Session tokens, email tokens and OAuth `state` are random 256-bit values; only their SHA-256 hashes are stored.
- PKCE verifiers are stored encrypted for the 10 minutes an OAuth flow may take.
- All credentials come from environment variables. `.env*` files are git-ignored (except `.env.example`, which holds no values), and nothing secret is bundled into client code: only server modules read `process.env`.

## Authentication and sessions

- Session cookie `__Host-sl_session`: `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`, no `Domain`. 7-day idle timeout (sliding) and 30-day absolute timeout. Logout deletes the session server-side.
- A password change or reset signs out every other session.
- Login: per-IP and per-email rate limits; the account is locked for 15 minutes after 10 consecutive failures. Error messages don't reveal whether an email is registered; neither does registration or password reset.
- Email verification is required before using the app. Verification and reset tokens are single-use and expire (24 h / 1 h).

## Authorization and isolation

- Every query for user content includes `userId` from the session (e.g. `getOwnedVideo(userId, id)`). Requests for someone else's IDs return **404**, so it isn't even revealed that they exist. Covered by integration and end-to-end tests.
- Roles: `USER` and `ADMIN`. The admin page shows aggregate counts only; there's no endpoint that lets an admin read another user's videos, posts or tokens.
- Media is served only through authenticated routes or short-lived signed URLs (S3 presigned, or HMAC-signed for local storage).
- OAuth: `state` is bound to the signed-in user and platform, single-use, and expires in 10 minutes. PKCE (S256) is used where supported. Only the minimum scopes needed to publish (and read basic metrics) are requested.

## Web protections

- **CSRF:** every mutating API request must carry an `Origin` header matching the app; combined with `SameSite=Lax` cookies.
- **XSS:** React escapes output. A strict CSP with a per-request nonce and `strict-dynamic` means injected scripts don't run; there is no `dangerouslySetInnerHTML` with user data. Also `frame-ancestors 'none'`, `object-src 'none'` and `base-uri 'self'`.
- **Headers:** HSTS (2 years, preload-ready), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, a restrictive `Permissions-Policy`, `Cross-Origin-Opener-Policy: same-origin`; no `X-Powered-By`.
- **SQL injection:** Prisma parameterises all queries. Raw SQL uses tagged templates (parameterised), never string concatenation.
- **Input validation:** every request body and query is validated with zod (types, lengths, enums, strict option objects).
- **Uploads:** extension and MIME allow-list, size limit and per-user storage quota at init. After upload, the stored size is checked and the file is inspected with ffprobe; files that aren't real video are rejected and deleted. Object keys are generated server-side (`u/<user>/v/<video>/<random>.<ext>`) and local paths are confined to the storage directory.
- **Rate limiting:** Postgres-backed fixed windows for auth, uploads, AI, OAuth and metrics. The client IP comes from the trusted proxy hop (`TRUST_PROXY_HOPS`), not the spoofable left-most `X-Forwarded-For` value.

## Audit log

`AuditLog` records sign-ups, logins (success and failure), password changes and resets, verification, account connections and disconnections, settings changes, post creation/approval/cancellation, video deletion and account deletion, with IP where relevant.

## Platform safety

SocialLane only does what the user explicitly approves, at the pace the user's limits and each platform allow. It has no engagement automation (no likes, follows, comments or view manipulation), and it pauses an account after repeated failures instead of retrying aggressively.

## Data rights

- **Export:** Settings → *Download export* (JSON; tokens excluded).
- **Delete account:** requires the password. Revokes platform tokens where supported, deletes files and all rows (cascade).
- **Disconnect account:** revokes where supported, wipes tokens, keeps history.

## Reporting a vulnerability

Please email the maintainer privately rather than opening a public issue. Include steps to reproduce.

## Operator checklist

- [ ] `APP_URL` is `https://…`; the platform terminates TLS.
- [ ] Strong random `SESSION_SECRET`, `TOKEN_ENCRYPTION_KEY`, `CRON_SECRET`, stored only in the host's secret settings; a backup of `TOKEN_ENCRYPTION_KEY` in a password manager.
- [ ] The R2/S3 bucket is private, its API token is scoped to that bucket, and CORS allows only your origin.
- [ ] Database credentials are unique to this app; SSL is required.
- [ ] SMTP domain has SPF/DKIM.
- [ ] `ADMIN_EMAILS` contains only your address.
- [ ] Dependencies are kept up to date (`npm audit`, Dependabot).
