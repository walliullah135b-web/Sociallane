import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth/session";
import { decryptSecret, encryptSecret, sha256 } from "@/lib/crypto";
import { env } from "@/lib/env";
import { getAdapter, platformFromSlug } from "@/lib/platforms";
import { PublishError } from "@/lib/publishing/errors";
import { resumeAccountPosts } from "@/lib/services/accounts";
import { audit } from "@/lib/audit";
import { Prisma } from "@prisma/client";
import { oauthStateValid } from "@/lib/auth/oauth-state";

export async function GET(req: NextRequest, { params }: { params: Promise<{ platform: string }> }) {
  const base = env().APP_URL;
  const desktop = process.env.SOCIALLANE_DESKTOP === "1";
  const fail = (msg: string) =>
    desktop ? desktopPage(false, msg.slice(0, 300)) : NextResponse.redirect(`${base}/accounts?error=${encodeURIComponent(msg.slice(0, 300))}`);
  const { platform: slug } = await params;
  const platform = platformFromSlug(slug);
  if (!platform) return fail("Unknown platform");

  const q = req.nextUrl.searchParams;
  const state = q.get("state") ?? "";
  // Desktop app: the platform's sign-in page opens in the user's normal browser (Google and
  // others refuse embedded app windows), which does not share the app window's session cookie.
  // There the single-use, 10-minute, 256-bit state alone identifies the request. The app has
  // exactly one account and listens on 127.0.0.1 only.
  const desktopMode = process.env.SOCIALLANE_DESKTOP === "1";
  const session = await getSessionUser();
  if (!session && !desktopMode) return NextResponse.redirect(`${base}/login?next=/accounts`);

  // State must exist, be unexpired, match this platform AND the signed-in user (prevents login CSRF / account mix-ups).
  const rec = state ? await prisma.oAuthState.findUnique({ where: { stateHash: sha256(state) } }) : null;
  if (rec) await prisma.oAuthState.delete({ where: { id: rec.id } }).catch(() => {});
  if (!oauthStateValid(rec, { platform, sessionUserId: session?.user.id ?? null, desktop: desktopMode }) || !rec)
    return fail("The connection request expired or was invalid. Please try again.");
  const userId = rec.userId;

  const denied = q.get("error") ?? q.get("error_code");
  if (denied) return fail(`${getAdapter(platform).label}: ${q.get("error_description") ?? q.get("error_message") ?? denied}`);
  const code = q.get("code");
  if (!code) return fail("No authorization code was returned");

  const adapter = getAdapter(platform);
  try {
    const identities = await adapter.exchangeCode({
      code,
      codeVerifier: rec.codeVerifierEnc ? decryptSecret(rec.codeVerifierEnc) : undefined,
      redirectUri: `${base}/api/oauth/${slug}/callback`,
    });
    let resumed = 0;
    for (const id of identities) {
      const tokenFields = {
        accessTokenEnc: encryptSecret(id.tokens.accessToken),
        refreshTokenEnc: id.tokens.refreshToken ? encryptSecret(id.tokens.refreshToken) : null,
        tokenExpiresAt: id.tokens.expiresAt ?? null,
        refreshExpiresAt: id.tokens.refreshExpiresAt ?? null,
        scopes: id.tokens.scopes,
        displayName: id.displayName.slice(0, 200),
        username: id.username ?? null,
        avatarUrl: id.avatarUrl ?? null,
        meta: (id.meta ?? Prisma.DbNull) as Prisma.InputJsonValue,
        status: "ACTIVE" as const,
        statusReason: null,
        consecutiveFailures: 0,
        lastCheckedAt: new Date(),
      };
      const acc = await prisma.socialAccount.upsert({
        where: { userId_platform_externalId: { userId: userId, platform, externalId: id.externalId } },
        create: { userId: userId, platform, externalId: id.externalId, ...tokenFields },
        update: tokenFields,
      });
      resumed += await resumeAccountPosts(acc.id);
    }
    await audit("account.connect", { userId: userId, meta: { platform, count: identities.length } });
    if (desktop)
      return desktopPage(true, `Connected ${identities.length} ${adapter.label} account${identities.length === 1 ? "" : "s"}.${resumed ? ` ${resumed} paused post(s) resumed.` : ""}`);
    return NextResponse.redirect(`${base}/accounts?connected=${identities.length}&platform=${slug}${resumed ? `&resumed=${resumed}` : ""}`);
  } catch (err) {
    console.error(`[oauth] ${platform} callback failed`, err);
    return fail(err instanceof PublishError ? err.message : "Connecting the account failed. Please try again.");
  }
}

const esc = (t: string) => t.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Shown in the user's browser after a desktop sign-in. The app window refreshes by itself. */
function desktopPage(ok: boolean, message: string) {
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>SocialLane</title>
<style>body{font:16px -apple-system,system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1.5rem;color:#111}
h1{font-size:1.4rem}.err{color:#b42318}</style></head><body>
<h1>${ok ? "Done" : "Not connected"}</h1><p class="${ok ? "" : "err"}">${esc(message)}</p>
<p>You can close this tab and go back to the SocialLane app.</p></body></html>`;
  return new NextResponse(html, {
    status: ok ? 200 : 400,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'" },
  });
}
