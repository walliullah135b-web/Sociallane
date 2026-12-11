import { cookies } from "next/headers";
import type { User } from "@prisma/client";
import { prisma } from "../db";
import { randomToken, sha256 } from "../crypto";
import { isProd } from "../env";
import { unauthorized, forbidden } from "../errors";

const IDLE_TIMEOUT_MS = 7 * 24 * 3600 * 1000; // sliding: 7 days of inactivity ends the session
const ABSOLUTE_TIMEOUT_MS = 30 * 24 * 3600 * 1000; // hard cap: 30 days
const TOUCH_INTERVAL_MS = 5 * 60 * 1000;

export function sessionCookieName() {
  // __Host- prefix forces Secure, Path=/ and no Domain: cookie cannot be set by subdomains.
  return isProd() ? "__Host-sl_session" : "sl_session";
}

export type SafeUser = Omit<User, "passwordHash" | "failedLoginCount" | "lockedUntil">;

export function toSafeUser(u: User): SafeUser {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { passwordHash, failedLoginCount, lockedUntil, ...safe } = u;
  return safe;
}

export async function createSession(userId: string, meta: { ip?: string | null; userAgent?: string | null }) {
  const token = randomToken(32);
  const now = Date.now();
  await prisma.session.create({
    data: {
      tokenHash: sha256(token),
      userId,
      expiresAt: new Date(now + IDLE_TIMEOUT_MS),
      ip: meta.ip ?? null,
      userAgent: meta.userAgent?.slice(0, 300) ?? null,
    },
  });
  const jar = await cookies();
  jar.set(sessionCookieName(), token, {
    httpOnly: true,
    secure: isProd(),
    sameSite: "lax",
    path: "/",
    maxAge: Math.floor(ABSOLUTE_TIMEOUT_MS / 1000),
  });
}

/** Validates the session token from the cookie. Returns null when absent/expired. */
export async function getSessionUser(): Promise<{ user: User; sessionId: string } | null> {
  const jar = await cookies();
  const token = jar.get(sessionCookieName())?.value;
  if (!token || token.length > 100) return null;
  const session = await prisma.session.findUnique({ where: { tokenHash: sha256(token) }, include: { user: true } });
  if (!session) return null;
  const now = Date.now();
  if (session.expiresAt.getTime() < now || session.createdAt.getTime() + ABSOLUTE_TIMEOUT_MS < now) {
    await prisma.session.delete({ where: { id: session.id } }).catch(() => {});
    return null;
  }
  if (now - session.lastSeenAt.getTime() > TOUCH_INTERVAL_MS) {
    await prisma.session.update({
      where: { id: session.id },
      data: { lastSeenAt: new Date(now), expiresAt: new Date(now + IDLE_TIMEOUT_MS) },
    });
  }
  return { user: session.user, sessionId: session.id };
}

export async function requireUser(opts: { verified?: boolean; admin?: boolean } = {}) {
  const s = await getSessionUser();
  if (!s) throw unauthorized();
  if (opts.verified !== false && !s.user.emailVerifiedAt) throw forbidden("Please verify your email address first");
  if (opts.admin && s.user.role !== "ADMIN") throw forbidden();
  return s;
}

export async function destroySession() {
  const jar = await cookies();
  const token = jar.get(sessionCookieName())?.value;
  if (token) await prisma.session.deleteMany({ where: { tokenHash: sha256(token) } });
  jar.delete(sessionCookieName());
}

export async function destroyAllSessions(userId: string, exceptSessionId?: string) {
  await prisma.session.deleteMany({ where: { userId, ...(exceptSessionId ? { id: { not: exceptSessionId } } : {}) } });
}
