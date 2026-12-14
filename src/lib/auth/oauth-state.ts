import type { Platform } from "@prisma/client";

/**
 * Whether an OAuth callback may use a stored state record.
 * Server: the browser that finishes sign-in must be signed in as the user who started it
 * (prevents login CSRF and account mix-ups).
 * Desktop app: sign-in finishes in the user's normal browser, which has no SocialLane
 * session, so the single-use, 10-minute, 256-bit state alone identifies the request. A
 * browser that does have a session must still match.
 */
export function oauthStateValid(
  rec: { platform: Platform; userId: string; expiresAt: Date } | null,
  opts: { platform: Platform; sessionUserId: string | null; desktop: boolean; now?: Date },
): boolean {
  if (!rec || rec.expiresAt < (opts.now ?? new Date()) || rec.platform !== opts.platform) return false;
  if (opts.sessionUserId) return rec.userId === opts.sessionUserId;
  return opts.desktop;
}
