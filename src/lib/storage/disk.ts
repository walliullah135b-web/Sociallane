import { mkdir, statfs } from "node:fs/promises";
import path from "node:path";
import { prisma } from "../db";
import { env } from "../env";
import { badRequest } from "../errors";

export interface DiskStatus {
  totalBytes: number;
  freeBytes: number;
  reserveBytes: number;
  /** Bytes the app's own videos use according to the database. */
  videoBytes: number;
  /** Optional overall cap for all users together (STORAGE_TOTAL_LIMIT_GB). */
  limitBytes: number | null;
}

/** Disk usage of the local storage volume. Only meaningful with STORAGE_DRIVER=local. */
export async function diskStatus(): Promise<DiskStatus> {
  const dir = path.resolve(env().LOCAL_STORAGE_DIR);
  await mkdir(dir, { recursive: true });
  const s = await statfs(dir);
  const used = await prisma.video.aggregate({ where: { deletedAt: null }, _sum: { sizeBytes: true } });
  const limitGb = env().STORAGE_TOTAL_LIMIT_GB;
  return {
    totalBytes: s.blocks * s.bsize,
    freeBytes: s.bavail * s.bsize,
    reserveBytes: env().MIN_FREE_DISK_MB * 1024 * 1024,
    videoBytes: Number(used._sum.sizeBytes ?? 0),
    limitBytes: limitGb ? limitGb * 1024 ** 3 : null,
  };
}

/**
 * Refuse an upload that would fill the server's disk. A full disk on a single
 * free VM would also stop Postgres, so a safety reserve is always kept free.
 */
export async function assertDiskSpaceFor(bytes: number) {
  if (env().STORAGE_DRIVER !== "local") return;
  const d = await diskStatus();
  // Chunked uploads briefly need the parts and the assembled file at the same time.
  if (d.freeBytes - bytes * 2 < d.reserveBytes)
    throw badRequest("The server is running low on disk space, so new uploads are paused. Delete unused videos or ask the administrator to free space.");
  if (d.limitBytes !== null && d.videoBytes + bytes > d.limitBytes)
    throw badRequest("The server's total video storage limit has been reached. Delete unused videos first.");
}
