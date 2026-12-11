import { handler, parseJson } from "@/lib/http";
import { requireUser } from "@/lib/auth/session";
import { createPosts, createPostsSchema } from "@/lib/services/posts";

/** Dry run: returns errors/warnings for prospective posts without saving anything. */
export const POST = handler(async (req) => {
  const { user } = await requireUser();
  const body = await parseJson(req, createPostsSchema);
  return createPosts(user.id, { ...body, dryRun: true });
});
