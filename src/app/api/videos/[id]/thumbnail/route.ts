import { NextResponse, type NextRequest } from "next/server";
import { requireUser } from "@/lib/auth/session";
import { errorResponse } from "@/lib/http";
import { redirectOrServe } from "@/lib/media";
import { getOwnedVideo } from "@/lib/services/videos";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { user } = await requireUser();
    const video = await getOwnedVideo(user.id, (await params).id, { includeDeleted: true });
    if (!video.thumbnailKey) return new NextResponse(null, { status: 404 });
    return redirectOrServe(req, video.thumbnailKey, "image/jpeg", 3600);
  } catch (err) {
    return errorResponse(err);
  }
}
