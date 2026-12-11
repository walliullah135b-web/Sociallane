import { z } from "zod";
import { handler, parseJson } from "@/lib/http";
import { requireUser } from "@/lib/auth/session";
import { rateLimit } from "@/lib/ratelimit";
import { requestAnalysis } from "@/lib/services/videos";

export const POST = handler<{ id: string }>(async (req, { id }) => {
  const { user } = await requireUser();
  await rateLimit(`ai:${user.id}`, 20, 3600);
  const body = await parseJson(req, z.object({ notes: z.string().max(1000).optional() }));
  await requestAnalysis(user.id, id, body.notes);
  return { ok: true };
});
