import { prisma } from "@/lib/db";
import { handler } from "@/lib/http";
import { requireUser } from "@/lib/auth/session";
import { notFound } from "@/lib/errors";

export const DELETE = handler<{ id: string }>(async (_req, { id }) => {
  const { user } = await requireUser();
  const r = await prisma.scheduleTemplate.deleteMany({ where: { id, userId: user.id } });
  if (!r.count) throw notFound("Template not found");
  return { ok: true };
});
