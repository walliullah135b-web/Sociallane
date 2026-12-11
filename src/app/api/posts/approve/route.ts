import { z } from "zod";
import { handler, parseJson } from "@/lib/http";
import { requireUser } from "@/lib/auth/session";
import { approvePosts } from "@/lib/services/posts";

export const POST = handler(async (req) => {
  const { user } = await requireUser();
  const { ids } = await parseJson(req, z.object({ ids: z.array(z.string().max(40)).min(1).max(200) }));
  return approvePosts(user.id, ids);
});
