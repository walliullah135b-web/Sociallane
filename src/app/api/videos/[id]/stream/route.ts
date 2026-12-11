import type { NextRequest } from "next/server";
import { requireUser } from "@/lib/auth/session";
import { errorResponse } from "@/lib/http";
import { redirectOrServe } from "@/lib/media";
import { getOwnedVideo } from "@/lib/services/videos";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { user } = await requireUser();
    const video = await getOwnedVideo(user.id, (await params).id);
    const download = req.nextUrl.searchParams.get("download") === "1";
    return redirectOrServe(req, video.storageKey, video.mimeType, 0, download ? video.originalFilename : undefined);
  } catch (err) {
    return errorResponse(err);
  }
}
