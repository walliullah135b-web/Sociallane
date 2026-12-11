import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { consumeEmailToken } from "@/lib/auth/tokens";
import { env } from "@/lib/env";
import { audit } from "@/lib/audit";

export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get("token") ?? "";
  const userId = await consumeEmailToken(token, "VERIFY_EMAIL");
  const base = env().APP_URL;
  if (!userId) return NextResponse.redirect(`${base}/verify-email?error=invalid`);
  await prisma.user.update({ where: { id: userId }, data: { emailVerifiedAt: new Date() } });
  await audit("auth.email_verified", { userId });
  return NextResponse.redirect(`${base}/dashboard?verified=1`);
}
