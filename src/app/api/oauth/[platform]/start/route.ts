import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth/session";
import { encryptSecret, pkcePair, randomToken, sha256 } from "@/lib/crypto";
import { env } from "@/lib/env";
import { errorResponse } from "@/lib/http";
import { getAdapter, platformFromSlug } from "@/lib/platforms";
import { rateLimit } from "@/lib/ratelimit";
import { badRequest, notFound } from "@/lib/errors";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ platform: string }> }) {
  try {
    const { user } = await requireUser();
    const { platform: slug } = await params;
    const platform = platformFromSlug(slug);
    if (!platform) throw notFound("Unknown platform");
    const adapter = getAdapter(platform);
    if (!adapter.isConfigured()) throw badRequest(`${adapter.label} is not configured on this server yet. See docs/OAUTH_SETUP.md.`);
    await rateLimit(`oauth:${user.id}`, 20, 3600);

    const state = randomToken(32);
    const pkce = adapter.usesPkce ? pkcePair() : null;
    await prisma.oAuthState.create({
      data: {
        stateHash: sha256(state),
        userId: user.id,
        platform,
        codeVerifierEnc: pkce ? encryptSecret(pkce.verifier) : null,
        expiresAt: new Date(Date.now() + 10 * 60_000),
      },
    });
    const redirectUri = `${env().APP_URL}/api/oauth/${slug}/callback`;
    return NextResponse.redirect(adapter.authorizeUrl({ state, codeChallenge: pkce?.challenge, redirectUri }));
  } catch (err) {
    return errorResponse(err);
  }
}
