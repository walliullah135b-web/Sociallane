/**
 * Desktop app on macOS: keep the Mac from idle-sleeping while a post is about to publish
 * or is publishing, using Apple's own `caffeinate` tool. It cannot keep a Mac awake with the
 * lid closed (unless an external display is attached) and nothing runs while the Mac is
 * asleep or off: posts missed that way are caught up when it wakes (see MISSED_GRACE_HOURS).
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { platform } from "node:os";
import { prisma } from "../lib/db";

const CAFFEINATE = "/usr/bin/caffeinate";
const LOOKAHEAD_MS = 15 * 60_000;
let proc: ChildProcess | null = null;

export const keepAwakeSupported = () => platform() === "darwin" && process.env.SOCIALLANE_DESKTOP === "1" && existsSync(CAFFEINATE);

/** True while there is publishing work now or within the next 15 minutes. */
export async function publishingSoon(now = new Date()): Promise<boolean> {
  const soon = new Date(now.getTime() + LOOKAHEAD_MS);
  const [posts, jobs] = await Promise.all([
    prisma.post.count({
      where: {
        OR: [
          { status: { in: ["PROCESSING", "PUBLISHING"] } },
          {
            status: "SCHEDULED",
            // Ignore anything stuck far in the past so the Mac can never be kept awake forever.
            scheduledAt: { gte: new Date(now.getTime() - 24 * 3600_000) },
            OR: [{ nextAttemptAt: { lte: soon } }, { nextAttemptAt: null, scheduledAt: { lte: soon } }],
          },
        ],
      },
    }),
    prisma.job.count({ where: { status: { in: ["QUEUED", "RUNNING"] }, runAt: { lte: soon } } }),
  ]);
  return posts + jobs > 0;
}

export async function updateKeepAwake() {
  if (!keepAwakeSupported()) return;
  const busy = await publishingSoon();
  if (busy && !proc) {
    // -i: prevent idle sleep; -w: stop by itself if this worker exits.
    proc = spawn(CAFFEINATE, ["-i", "-w", String(process.pid)], { stdio: "ignore" });
    proc.on("exit", () => (proc = null));
    proc.on("error", () => (proc = null));
    console.log("[worker] keeping the Mac awake while posts are due");
  } else if (!busy && proc) {
    proc.kill();
    proc = null;
    console.log("[worker] nothing due soon; the Mac may sleep normally");
  }
}

export function releaseKeepAwake() {
  proc?.kill();
  proc = null;
}
