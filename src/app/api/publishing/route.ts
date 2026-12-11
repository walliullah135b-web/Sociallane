import { z } from "zod";
import { handler, parseJson } from "@/lib/http";
import { requireUser } from "@/lib/auth/session";
import { setWorkspacePaused } from "@/lib/services/posts";

export const POST = handler(async (req) => {
  const { user } = await requireUser();
  const { paused } = await parseJson(req, z.object({ paused: z.boolean() }));
  return setWorkspacePaused(user.id, paused);
});
