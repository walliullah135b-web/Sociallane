import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { handler, parseJson } from "@/lib/http";
import { requireUser } from "@/lib/auth/session";
import { conflict } from "@/lib/errors";
import { bulkScheduleSchema } from "@/lib/services/posts";

const configSchema = bulkScheduleSchema.pick({ accounts: true, everyNDays: true, skipWeekdays: true });

export const GET = handler(async () => {
  const { user } = await requireUser();
  return { templates: await prisma.scheduleTemplate.findMany({ where: { userId: user.id }, orderBy: { name: "asc" } }) };
});

export const POST = handler(async (req) => {
  const { user } = await requireUser();
  const body = await parseJson(req, z.object({ name: z.string().trim().min(1).max(80), config: configSchema }));
  if ((await prisma.scheduleTemplate.count({ where: { userId: user.id } })) >= 50) throw conflict("Template limit reached");
  const template = await prisma.scheduleTemplate.upsert({
    where: { userId_name: { userId: user.id, name: body.name } },
    create: { userId: user.id, name: body.name, config: body.config as Prisma.InputJsonValue },
    update: { config: body.config as Prisma.InputJsonValue },
  });
  return { template };
});
