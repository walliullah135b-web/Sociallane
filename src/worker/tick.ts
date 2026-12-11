import type { Prisma } from "@prisma/client";
import { prisma } from "../lib/db";
import { env } from "../lib/env";
import { claimJobs, completeJob, failJob } from "../lib/jobs";
import { runPublishPass } from "../lib/publishing/engine";
import { analyzeVideoJob, probeVideoJob } from "../lib/services/videos";
import { checkAccountHealth, cleanup, refreshMetrics, sendReminders } from "../lib/maintenance";

export type Schedules = Partial<Record<"reminders" | "health" | "cleanup" | "metrics", number>>;

const EVERY = { reminders: 5 * 60_000, health: 60 * 60_000, cleanup: 60 * 60_000, metrics: 6 * 3600_000 };

async function due(name: keyof typeof EVERY, s: Schedules, fn: () => Promise<unknown>) {
  const now = Date.now();
  if (s[name] && now - s[name]! < EVERY[name]) return;
  s[name] = now;
  try {
    await fn();
  } catch (err) {
    console.error(`[worker] ${name} failed`, err);
  }
}

async function runJobs(workerId: string) {
  const jobs = await claimJobs(workerId, 2);
  await Promise.all(
    jobs.map(async (job) => {
      const p = job.payload as { videoId?: string; notes?: string | null };
      try {
        if (job.type === "video.probe") await probeVideoJob(p.videoId!);
        else if (job.type === "video.analyze") await analyzeVideoJob(p.videoId!, p.notes);
        else throw new Error(`Unknown job type ${job.type}`);
        await completeJob(job);
      } catch (err) {
        console.error(`[worker] job ${job.type} ${job.id} failed:`, (err as Error).message);
        const gaveUp = await failJob(job, err);
        if (gaveUp && job.type === "video.probe" && p.videoId)
          await prisma.video.update({ where: { id: p.videoId }, data: { status: "FAILED", statusReason: `Processing failed: ${(err as Error).message}`.slice(0, 500) } }).catch(() => {});
      }
    }),
  );
  return jobs.length;
}

/** One unit of worker work. Also used by /api/cron/tick for serverless setups. */
export async function runWorkerTick(workerId: string, schedules: Schedules, opts: { budgetMs?: number } = {}) {
  const start = Date.now();
  await prisma.workerHeartbeat.upsert({
    where: { id: workerId.split(":")[0] },
    create: { id: workerId.split(":")[0], lastBeatAt: new Date(), info: { workerId } as Prisma.InputJsonValue },
    update: { lastBeatAt: new Date(), info: { workerId } as Prisma.InputJsonValue },
  });
  const published = await runPublishPass(workerId, env().WORKER_CONCURRENCY);
  let jobs = 0;
  while ((await runJobs(workerId)) > 0) {
    jobs++;
    if (opts.budgetMs && Date.now() - start > opts.budgetMs) break;
  }
  await due("reminders", schedules, () => sendReminders());
  await due("health", schedules, () => checkAccountHealth());
  await due("cleanup", schedules, () => cleanup());
  await due("metrics", schedules, () => refreshMetrics());
  return { published, jobs };
}
