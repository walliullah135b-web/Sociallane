import { z } from "zod";
import { prisma } from "@/lib/db";
import { handler, parseJson } from "@/lib/http";
import { requireUser } from "@/lib/auth/session";
import { conflict } from "@/lib/errors";

export const GET = handler(async () => {
  const { user } = await requireUser();
  const folders = await prisma.folder.findMany({
    where: { userId: user.id },
    orderBy: { name: "asc" },
    include: { _count: { select: { videos: { where: { deletedAt: null } } } } },
  });
  return { folders };
});

export const POST = handler(async (req) => {
  const { user } = await requireUser();
  const { name } = await parseJson(req, z.object({ name: z.string().trim().min(1).max(60) }));
  if ((await prisma.folder.count({ where: { userId: user.id } })) >= 200) throw conflict("Folder limit reached");
  const exists = await prisma.folder.findUnique({ where: { userId_name: { userId: user.id, name } } });
  if (exists) throw conflict("A folder with this name already exists");
  return { folder: await prisma.folder.create({ data: { userId: user.id, name } }) };
});
