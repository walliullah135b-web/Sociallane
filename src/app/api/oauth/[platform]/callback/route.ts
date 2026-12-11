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

export async function GET(req: NextRequest, { params }: { params: Promise<{ platform: string }> }) {
  const base = env().APP_URL;
  const fail = (msg: string) => NextResponse.redirect(`${base}/accounts?error=${encodeURIComponent(msg.slice(0, 300))}`);
  const { platform: slug } = await params;
  const platform = platformFromSlug(slug);
  if (!platform) return fail("Unknown platform");

  const q = req.nextUrl.searchParams;
  const state = q.get("state") ?? "";
  const session = await getSessionUser();
  if (!session) return NextResponse.redirect(`${base}/login?next=/accounts`);

  // State must exist, be unexpired, match this platform AND the signed-in user (prevents login CSRF / account mix-ups).
  const rec = state ? await prisma.oAuthState.findUnique({ where: { stateHash: sha256(state) } }) : null;
  if (rec) await prisma.oAuthState.delete({ where: { id: rec.id } }).catch(() => {});
  if (!rec || rec.expiresAt < new Date() || rec.platform !== platform || rec.userId !== session.user.id) return fail("The connection request expired or was invalid. Please try again.");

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
        where: { userId_platform_externalId: { userId: session.user.id, platform, externalId: id.externalId } },
        create: { userId: session.user.id, platform, externalId: id.externalId, ...tokenFields },
        update: tokenFields,
      });
      resumed += await resumeAccountPosts(acc.id);
    }
    await audit("account.connect", { userId: session.user.id, meta: { platform, count: identities.length } });
    return NextResponse.redirect(`${base}/accounts?connected=${identities.length}&platform=${slug}${resumed ? `&resumed=${resumed}` : ""}`);
  } catch (err) {
    console.error(`[oauth] ${platform} callback failed`, err);
    return fail(err instanceof PublishError ? err.message : "Connecting the account failed. Please try again.");
  }
}
