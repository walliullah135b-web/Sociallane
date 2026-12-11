import { Readable } from "node:stream";
import { handler } from "@/lib/http";
import { requireUser } from "@/lib/auth/session";
import { badRequest, conflict } from "@/lib/errors";
import { storage } from "@/lib/storage";
import { localPartBytes } from "@/lib/storage/local";
import { getOwnedVideo } from "@/lib/services/videos";

export const runtime = "nodejs";

/**
 * Upload target for the local storage driver (S3 uploads go straight to the bucket).
 * Small files arrive in one PUT; larger files arrive as numbered parts
 * (?uploadId=…&part=N) that are joined by /complete.
 */
export const PUT = handler<{ id: string }>(async (req, { id }) => {
  const { user } = await requireUser();
  const s = storage();
  if (s.kind !== "local" || !s.writeStream || !s.writePart) throw badRequest("Direct uploads are only used with local storage");
  const video = await getOwnedVideo(user.id, id);
  const key = video.pendingStorageKey ?? video.storageKey;
  if (!video.pendingStorageKey && video.status !== "UPLOADING") throw conflict("Upload already completed");
  const expected: number = video.pendingStorageKey ? JSON.parse(video.statusReason ?? "{}").replacing?.size : Number(video.sizeBytes);
  const declared = Number(req.headers.get("content-length"));
  if (!req.body) throw badRequest("Missing upload body");
  const body = Readable.fromWeb(req.body as import("node:stream/web").ReadableStream);

  const uploadId = req.nextUrl.searchParams.get("uploadId");
  if (uploadId) {
    if (!video.uploadId || uploadId !== video.uploadId) throw conflict("This upload session has expired. Please start the upload again.");
    const partSize = localPartBytes();
    const count = Math.ceil(expected / partSize);
    const part = Number(req.nextUrl.searchParams.get("part"));
    if (!Number.isInteger(part) || part < 1 || part > count) throw badRequest("Invalid part number");
    const partExpected = part < count ? partSize : expected - partSize * (count - 1);
    if (declared && declared !== partExpected) throw badRequest("Part size does not match");
    const { size, etag } = await s.writePart(uploadId, part, body);
    if (size !== partExpected) throw badRequest(`Part ${part} incomplete: received ${size} of ${partExpected} bytes`);
    return new Response(JSON.stringify({ ok: true, bytes: size }), {
      headers: { "content-type": "application/json", "cache-control": "no-store", etag },
    });
  }

  if (video.uploadId) throw badRequest("This upload must be sent in parts");
  if (declared && declared !== expected) throw badRequest("Upload size does not match the declared file size");
  const written = await s.writeStream(key, body);
  if (written !== expected) {
    await s.delete(key);
    throw badRequest(`Upload incomplete: received ${written} of ${expected} bytes`);
  }
  return { ok: true, bytes: written };
});
