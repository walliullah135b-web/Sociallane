import type { Prisma } from "@prisma/client";
import { prisma } from "./db";

export async function audit(
  action: string,
  opts: { userId?: string | null; targetType?: string; targetId?: string; ip?: string | null; meta?: Prisma.InputJsonValue } = {},
) {
  try {
    await prisma.auditLog.create({
      data: {
        action,
        userId: opts.userId ?? null,
        targetType: opts.targetType,
        targetId: opts.targetId,
        ip: opts.ip ?? null,
        meta: opts.meta,
      },
    });
  } catch (err) {
    // Audit failures must never break the user flow, but they must be visible.
    console.error("[audit] failed to write audit log", action, err);
  }
}
