import { NextResponse, type NextRequest } from "next/server";
import { verifyLocalSignature } from "@/lib/storage/local";
import { serveObject } from "@/lib/media";
import { prisma } from "@/lib/db";

/**
 * Signed, expiring URLs for the local storage driver. Used when a platform
 * (Instagram, Facebook) must download the video itself.
 */
export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams;
  const key = p.get("key") ?? "";
  if (!verifyLocalSignature(key, Number(p.get("exp")), p.get("sig") ?? "")) return new NextResponse("Forbidden", { status: 403 });
  const video = await prisma.video.findFirst({ where: { storageKey: key }, select: { mimeType: true } });
  return serveObject(req, key, video?.mimeType ?? "application/octet-stream");
}
