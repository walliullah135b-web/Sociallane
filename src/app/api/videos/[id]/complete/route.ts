import { handler, parseJson } from "@/lib/http";
import { requireUser } from "@/lib/auth/session";
import { completeUpload, completeUploadSchema } from "@/lib/services/videos";
import { audit } from "@/lib/audit";

export const POST = handler<{ id: string }>(async (req, { id }) => {
  const { user } = await requireUser();
  const body = await parseJson(req, completeUploadSchema);
  const video = await completeUpload(user.id, id, body);
  await audit("video.upload", { userId: user.id, targetType: "video", targetId: id });
  return { video };
});
