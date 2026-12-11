import { Readable } from "node:stream";
import { handler } from "@/lib/http";
import { requireUser } from "@/lib/auth/session";
import { badRequest, conflict } from "@/lib/errors";
import { storage } from "@/lib/storage";
import { getOwnedVideo } from "@/lib/services/videos";

export const runtime = "nodejs";

/** Direct upload target for the local storage driver (S3/R2 uploads go straight to the bucket). */
export const PUT = handler<{ id: string }>(async (req, { id }) => {
  const { user } = await requireUser();
  const s = storage();
  if (s.kind !== "local" || !s.writeStream) throw badRequest("Direct uploads are only used with local storage");
  const video = await getOwnedVideo(user.id, id);
  const key = video.pendingStorageKey ?? video.storageKey;
  if (!video.pendingStorageKey && video.status !== "UPLOADING") throw conflict("Upload already completed");
  const expected = video.pendingStorageKey ? JSON.parse(video.statusReason ?? "{}").replacing?.size : Number(video.sizeBytes);
  const declared = Number(req.headers.get("content-length"));
  if (!req.body || (declared && declared !== expected)) throw badRequest("Upload size does not match the declared file size");
  const written = await s.writeStream(key, Readable.fromWeb(req.body as import("node:stream/web").ReadableStream));
  if (written !== expected) {
    await s.delete(key);
    throw badRequest(`Upload incomplete: received ${written} of ${expected} bytes`);
  }
  return { ok: true, bytes: written };
});
