import { z } from "zod";
import { prisma } from "@/lib/db";
import { handler, parseJson } from "@/lib/http";
import { requireUser } from "@/lib/auth/session";

export const POST = handler(async (req) => {
  const { user } = await requireUser({ verified: false });
  const body = await parseJson(req, z.object({ ids: z.array(z.string().max(40)).max(200).optional(), all: z.boolean().optional() }));
  await prisma.notification.updateMany({
    where: { userId: user.id, readAt: null, ...(body.all ? {} : { id: { in: body.ids ?? [] } }) },
    data: { readAt: new Date() },
  });
  return { ok: true };
});
