import { handler, parseJson } from "@/lib/http";
import { requireUser } from "@/lib/auth/session";
import { bulkSchedule, bulkScheduleSchema } from "@/lib/services/posts";

export const POST = handler(async (req) => {
  const { user } = await requireUser();
  return bulkSchedule(user.id, await parseJson(req, bulkScheduleSchema));
});
