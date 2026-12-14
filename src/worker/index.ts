/**
 * SocialLane background worker. Run as a separate, always-on process:
 *   npm run worker
 * It is safe to run several workers: all coordination happens in Postgres
 * (SELECT ... FOR UPDATE SKIP LOCKED + leases), so restarts and crashes never
 * lose or duplicate work.
 */
import { hostname } from "node:os";
import { randomUUID } from "node:crypto";
import { prisma } from "../lib/db";
import { env } from "../lib/env";
import { runWorkerTick, type Schedules } from "./tick";
import { releaseKeepAwake, updateKeepAwake } from "./keep-awake";

const workerId = `${hostname()}:${process.pid}:${randomUUID().slice(0, 8)}`;
let stopping = false;
let ticking: Promise<unknown> | null = null;

async function main() {
  const e = env(); // validate configuration at startup
  console.log(`[worker] ${workerId} starting (concurrency ${e.WORKER_CONCURRENCY}, poll ${e.WORKER_POLL_MS}ms)`);
  const schedules: Schedules = {};
  while (!stopping) {
    ticking = runWorkerTick(workerId, schedules).catch((err) => console.error("[worker] tick failed", err));
    await ticking;
    ticking = null;
    if (stopping) break;
    await updateKeepAwake().catch((err) => console.error("[worker] keep-awake check failed", err));
    await new Promise((r) => setTimeout(r, e.WORKER_POLL_MS));
  }
}

async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  console.log(`[worker] ${signal} received, finishing current work...`);
  // Give in-flight posts time to checkpoint; leases let another worker resume anything unfinished.
  await Promise.race([ticking, new Promise((r) => setTimeout(r, 25_000))]);
  releaseKeepAwake();
  await prisma.$disconnect();
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
// Desktop app: started by the SocialLane service over an IPC channel. If that parent dies
// (even if force-killed), stop too instead of running on without a database.
if (process.send) process.on("disconnect", () => void shutdown("parent exit"));

main().catch((err) => {
  console.error("[worker] fatal", err);
  process.exit(1);
});
