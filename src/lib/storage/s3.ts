import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import type { Readable } from "node:stream";
import { env } from "../env";
import type { StorageDriver, UploadPlan } from "./types";

const SINGLE_PUT_MAX = 100 * 1024 * 1024;
const PART_SIZE = 16 * 1024 * 1024;
const UPLOAD_URL_TTL = 6 * 3600;

export function createS3Driver(): StorageDriver {
  const e = env();
  if (!e.S3_BUCKET || !e.S3_ACCESS_KEY_ID || !e.S3_SECRET_ACCESS_KEY) {
    throw new Error("STORAGE_DRIVER=s3 requires S3_BUCKET, S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY");
  }
  const client = new S3Client({
    region: e.S3_REGION,
    endpoint: e.S3_ENDPOINT || undefined,
    forcePathStyle: e.S3_FORCE_PATH_STYLE === "true",
    credentials: { accessKeyId: e.S3_ACCESS_KEY_ID, secretAccessKey: e.S3_SECRET_ACCESS_KEY },
  });
  const Bucket = e.S3_BUCKET;

  return {
    kind: "s3",
    async initUpload(key, size, contentType): Promise<UploadPlan> {
      if (size <= SINGLE_PUT_MAX) {
        const url = await getSignedUrl(client, new PutObjectCommand({ Bucket, Key: key, ContentType: contentType, ContentLength: size }), {
          expiresIn: UPLOAD_URL_TTL,
        });
        return { mode: "single", url, method: "PUT", headers: { "content-type": contentType } };
      }
      const created = await client.send(new CreateMultipartUploadCommand({ Bucket, Key: key, ContentType: contentType }));
      const uploadId = created.UploadId!;
      const count = Math.ceil(size / PART_SIZE);
      const parts = await Promise.all(
        Array.from({ length: count }, async (_, i) => ({
          partNumber: i + 1,
          url: await getSignedUrl(client, new UploadPartCommand({ Bucket, Key: key, UploadId: uploadId, PartNumber: i + 1 }), {
            expiresIn: UPLOAD_URL_TTL,
          }),
        })),
      );
      return { mode: "multipart", uploadId, partSize: PART_SIZE, parts };
    },
    async completeUpload(key, uploadId, parts) {
      if (!uploadId) return; // single PUT needs no completion
      if (!parts?.length) throw new Error("Missing upload parts");
      await client.send(
        new CompleteMultipartUploadCommand({
          Bucket,
          Key: key,
          UploadId: uploadId,
          MultipartUpload: { Parts: [...parts].sort((a, b) => a.partNumber - b.partNumber).map((p) => ({ PartNumber: p.partNumber, ETag: p.etag })) },
        }),
      );
    },
    async abortUpload(key, uploadId) {
      if (uploadId) await client.send(new AbortMultipartUploadCommand({ Bucket, Key: key, UploadId: uploadId })).catch(() => {});
      await client.send(new DeleteObjectCommand({ Bucket, Key: key })).catch(() => {});
    },
    async head(key) {
      try {
        const r = await client.send(new HeadObjectCommand({ Bucket, Key: key }));
        return { size: Number(r.ContentLength ?? 0) };
      } catch {
        return null;
      }
    },
    async readStream(key, range) {
      const r = await client.send(new GetObjectCommand({ Bucket, Key: key, Range: range ? `bytes=${range.start}-${range.end}` : undefined }));
      return r.Body as Readable;
    },
    async readUrl(key, ttlSec, opts) {
      return getSignedUrl(client, new GetObjectCommand({ Bucket, Key: key, ResponseContentType: opts?.contentType }), { expiresIn: ttlSec });
    },
    async put(key, body, contentType) {
      await client.send(new PutObjectCommand({ Bucket, Key: key, Body: body, ContentType: contentType }));
    },
    async delete(key) {
      await client.send(new DeleteObjectCommand({ Bucket, Key: key }));
    },
    async downloadToFile(key, path) {
      const stream = await this.readStream(key);
      await pipeline(stream, createWriteStream(path));
    },
  };
}
