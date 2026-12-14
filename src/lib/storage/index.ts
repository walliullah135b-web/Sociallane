import { env } from "../env";
import { randomToken } from "../crypto";
import { createLocalDriver } from "./local";
import { createS3Driver } from "./s3";
import type { StorageDriver } from "./types";

let driver: StorageDriver | null = null;

export function storage(): StorageDriver {
  if (driver) return driver;
  driver = env().STORAGE_DRIVER === "s3" ? createS3Driver() : createLocalDriver();
  return driver;
}

export function videoKey(userId: string, videoId: string, ext: string) {
  return `u/${userId}/v/${videoId}/${randomToken(9)}.${ext}`;
}

export function thumbnailKey(userId: string, videoId: string) {
  return `u/${userId}/t/${videoId}-${randomToken(6)}.jpg`;
}

export type { StorageDriver, UploadPlan } from "./types";
