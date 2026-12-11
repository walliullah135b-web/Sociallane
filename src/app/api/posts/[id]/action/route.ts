import { z } from "zod";
import { handler, parseJson } from "@/lib/http";
import { requireUser } from "@/lib/auth/session";
import { approvePosts, cancelPost, pausePost, resumePost, retryPost } from "@/lib/services/posts";

const schema = z.object({ action: z.enum(["approve", "pause", "resume", "retry", "cancel"]), confirmNotPublished: z.boolean().default(false) });

export const POST = handler<{ id: string }>(async (req, { id }) => {
  const { user } = await requireUser();
  const { action, confirmNotPublished } = await parseJson(req, schema);
  switch (action) {
    case "approve":
      return approvePosts(user.id, [id]);
    case "pause":
      await pausePost(user.id, id);
      break;
    case "resume":
      await resumePost(user.id, id);
      break;
    case "retry":
      await retryPost(user.id, id, confirmNotPublished);
      break;
    case "cancel":
      await cancelPost(user.id, id);
      break;
  }
  return { ok: true };
});
