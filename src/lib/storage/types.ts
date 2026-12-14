import type { Readable } from "node:stream";

export type UploadPlan =
  | { mode: "multipart"; uploadId: string; partSize: number; parts: { partNumber: number; url: string }[] }
  | { mode: "single"; url: string; method: "PUT"; headers: Record<string, string> };

export interface StorageDriver {
  kind: "s3" | "local";
  /** Prepare a direct-to-storage upload. `localUploadUrl` is used by the local driver only. */
  initUpload(key: string, size: number, contentType: string, localUploadUrl: string): Promise<UploadPlan>;
  completeUpload(key: string, uploadId?: string, parts?: { partNumber: number; etag: string }[]): Promise<void>;
  abortUpload(key: string, uploadId?: string): Promise<void>;
  head(key: string): Promise<{ size: number } | null>;
  readStream(key: string, range?: { start: number; end: number }): Promise<Readable>;
  /** Time-limited URL that a third party (e.g. Instagram, Facebook) can fetch. */
  readUrl(key: string, ttlSec: number, opts?: { contentType?: string }): Promise<string>;
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  writeStream?(key: string, body: Readable): Promise<number>;
  /** Local driver only: store one chunk of a multipart upload. */
  writePart?(uploadId: string, partNumber: number, body: Readable): Promise<{ size: number; etag: string }>;
  /** Local driver only: absolute path of a stored file, so workers can read it without copying. */
  localPath?(key: string): string;
  delete(key: string): Promise<void>;
  downloadToFile(key: string, path: string): Promise<void>;
}
