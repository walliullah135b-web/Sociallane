import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

/** One SocialLane service per user: a second copy would fight over the same database. */
export async function acquireLock(file: string, url: string) {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await writeFile(file, JSON.stringify({ pid: process.pid, url, startedAt: new Date().toISOString() }), { flag: "wx", mode: 0o600 });
      return;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      const held = await readLock(file);
      if (held && isAlive(held.pid) && held.pid !== process.pid) {
        throw Object.assign(new Error(`SocialLane is already running (process ${held.pid})`), { code: "ALREADY_RUNNING" });
      }
      await rm(file, { force: true }); // stale: the previous run crashed or the Mac restarted
    }
  }
  throw new Error("Could not acquire the SocialLane lock");
}

export async function releaseLock(file: string) {
  const held = await readLock(file);
  if (!held || held.pid === process.pid) await rm(file, { force: true });
}

export async function readLock(file: string): Promise<{ pid: number; url: string; startedAt: string } | null> {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch {
    return null;
  }
}

export function isAlive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}
