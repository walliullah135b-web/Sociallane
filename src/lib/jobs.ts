import type { Job, Prisma } from "@prisma/client";
import { prisma } from "./db";
import { backoffMs } from "./publishing/errors";

/** Small persistent job queue on Postgres (video probing, AI analysis). */
export type JobType = "video.probe" | "video.analyze" | "metrics.refresh";

export async function enqueueJob(type: JobType, payload: Prisma.InputJsonValue, opts: { dedupeKey?: string; runAt?: Date; maxAttempts?: number } = {}) {
  if (opts.dedupeKey) {
    const existing = await prisma.job.findUnique({ where: { dedupeKey: opts.dedupeKey } });
    if (existing) return existing;
  }
  try {
    return await prisma.job.create({
      data: { type, payload, dedupeKey: opts.dedupeKey, runAt: opts.runAt ?? new Date(), maxAttempts: opts.maxAttempts ?? 3 },
    });
  } catch (err) {
    if ((err as { code?: string }).code === "P2002" && opts.dedupeKey) return prisma.job.findUniqueOrThrow({ where: { dedupeKey: opts.dedupeKey } });
    throw err;
  }
}

export async function claimJobs(workerId: string, limit: number): Promise<Job[]> {
  const ids = await prisma.$queryRaw<{ id: string }[]>`
    UPDATE "Job" SET "status" = 'RUNNING', "lockedBy" = ${workerId}, "lockedUntil" = now() + interval '30 minutes',
                     "attempts" = "attempts" + 1, "updatedAt" = now()
    WHERE id IN (
      SELECT id FROM "Job"
      WHERE ("status" = 'QUEUED' AND "runAt" <= now())
         OR ("status" = 'RUNNING' AND "lockedUntil" < now())
      ORDER BY "runAt" ASC LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    ) RETURNING id`;
  if (!ids.length) return [];
  return prisma.job.findMany({ where: { id: { in: ids.map((r) => r.id) } } });
}

export async function completeJob(job: Job) {
  // Release the dedupe key so the same work can be requested again later.
  await prisma.job.update({ where: { id: job.id }, data: { status: "DONE", lockedBy: null, lockedUntil: null, dedupeKey: null } });
}

export async function failJob(job: Job, err: unknown, opts: { permanent?: boolean } = {}) {
  const msg = err instanceof Error ? err.message : String(err);
  const giveUp = opts.permanent || job.attempts >= job.maxAttempts;
  await prisma.job.update({
    where: { id: job.id },
    data: {
      status: giveUp ? "FAILED" : "QUEUED",
      lastError: msg.slice(0, 2000),
      lockedBy: null,
      lockedUntil: null,
      runAt: giveUp ? undefined : new Date(Date.now() + backoffMs(job.attempts, 30_000, 15 * 60_000)),
      dedupeKey: giveUp ? null : undefined,
    },
  });
  return giveUp;
}
