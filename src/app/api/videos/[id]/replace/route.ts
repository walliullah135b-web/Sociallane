import { handler, parseJson } from "@/lib/http";
import { requireUser } from "@/lib/auth/session";
import { env } from "@/lib/env";
import { initUpload, initUploadSchema } from "@/lib/services/videos";

export const POST = handler<{ id: string }>(async (req, { id }) => {
  const { user } = await requireUser();
  const body = await parseJson(req, initUploadSchema.omit({ replaceVideoId: true, folderId: true }));
  return initUpload(user.id, { ...body, replaceVideoId: id }, env().APP_URL);
});
