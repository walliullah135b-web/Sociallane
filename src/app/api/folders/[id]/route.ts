import { z } from "zod";
import { prisma } from "@/lib/db";
import { handler, parseJson } from "@/lib/http";
import { requireUser } from "@/lib/auth/session";
import { notFound } from "@/lib/errors";

type P = { id: string };

async function owned(userId: string, id: string) {
  const f = await prisma.folder.findFirst({ where: { id, userId } });
  if (!f) throw notFound("Folder not found");
  return f;
}

export const PATCH = handler<P>(async (req, { id }) => {
  const { user } = await requireUser();
  await owned(user.id, id);
  const { name } = await parseJson(req, z.object({ name: z.string().trim().min(1).max(60) }));
  return { folder: await prisma.folder.update({ where: { id }, data: { name } }) };
});

export const DELETE = handler<P>(async (_req, { id }) => {
  const { user } = await requireUser();
  await owned(user.id, id);
  await prisma.folder.delete({ where: { id } }); // videos are kept (folderId set to null)
  return { ok: true };
});
