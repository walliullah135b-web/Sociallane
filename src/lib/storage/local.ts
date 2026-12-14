import { createReadStream, createWriteStream } from "node:fs";
import { copyFile, mkdir, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { env } from "../env";
import { hmac, randomToken, safeEqual } from "../crypto";
import type { StorageDriver } from "./types";

const UPLOAD_ID = /^[A-Za-z0-9_-]{8,64}$/;

/** Part size for chunked local uploads. Kept well under the 100 MB request limit of common free proxies/tunnels. */
export function localPartBytes() {
  return env().LOCAL_UPLOAD_PART_MB * 1024 * 1024;
}

/**
 * Filesystem storage for single-server installs (the $0 Oracle Always Free setup).
 * Files are never served statically: reads go through an authenticated route
 * or an HMAC-signed, expiring URL. Files larger than one part are uploaded in
 * chunks, so each HTTP request stays small and an interrupted upload resumes.
 */
export function createLocalDriver(): StorageDriver {
  const root = path.resolve(env().LOCAL_STORAGE_DIR);
  const resolve = (key: string) => {
    const p = path.resolve(root, key);
    if (!p.startsWith(root + path.sep) || key.startsWith(".")) throw new Error("Invalid storage key");
    return p;
  };
  const partsDir = (uploadId: string) => {
    if (!UPLOAD_ID.test(uploadId)) throw new Error("Invalid upload id");
    return path.join(root, ".parts", uploadId);
  };

  return {
    kind: "local",
    async initUpload(_key, size, contentType, localUploadUrl) {
      const partSize = localPartBytes();
      if (size <= partSize) return { mode: "single", url: localUploadUrl, method: "PUT", headers: { "content-type": contentType } };
      const uploadId = randomToken(18);
      const count = Math.ceil(size / partSize);
      const parts = Array.from({ length: count }, (_, i) => ({
        partNumber: i + 1,
        url: `${localUploadUrl}?uploadId=${encodeURIComponent(uploadId)}&part=${i + 1}`,
      }));
      return { mode: "multipart", uploadId, partSize, parts };
    },
    async writePart(uploadId, partNumber, body) {
      const dir = partsDir(uploadId);
      await mkdir(dir, { recursive: true });
      const final = path.join(dir, String(partNumber));
      const tmp = `${final}.${randomToken(6)}.tmp`;
      try {
        await pipeline(body, createWriteStream(tmp));
        const size = (await stat(tmp)).size;
        await rename(tmp, final); // re-uploading a part replaces it atomically
        return { size, etag: `"${uploadId.slice(0, 8)}-${partNumber}-${size}"` };
      } catch (err) {
        await rm(tmp, { force: true });
        throw err;
      }
    },
    async completeUpload(key, uploadId, parts) {
      if (!uploadId) return; // single-request upload: the file is already in place
      const dir = partsDir(uploadId);
      const present = new Set((await readdir(dir).catch(() => [] as string[])).filter((f) => /^\d+$/.test(f)).map(Number));
      const numbers = (parts ?? []).map((p) => p.partNumber).sort((a, b) => a - b);
      if (!numbers.length || numbers.some((n, i) => n !== i + 1 || !present.has(n))) throw new Error("Some upload parts are missing. Please retry the upload.");
      const dest = resolve(key);
      await mkdir(path.dirname(dest), { recursive: true });
      const tmp = `${dest}.${randomToken(6)}.tmp`;
      const out = createWriteStream(tmp);
      try {
        for (const n of numbers) await pipeline(createReadStream(path.join(dir, String(n))), out, { end: false });
        await new Promise<void>((res, rej) => out.end((err?: Error | null) => (err ? rej(err) : res())));
        await rename(tmp, dest);
      } catch (err) {
        out.destroy();
        await rm(tmp, { force: true });
        throw err;
      }
      await rm(dir, { recursive: true, force: true });
    },
    async abortUpload(key, uploadId) {
      if (uploadId) await rm(partsDir(uploadId), { recursive: true, force: true }).catch(() => {});
      if (key) await rm(resolve(key), { force: true });
    },
    async head(key) {
      try {
        const s = await stat(resolve(key));
        return { size: s.size };
      } catch {
        return null;
      }
    },
    async readStream(key, range) {
      return createReadStream(resolve(key), range ? { start: range.start, end: range.end } : undefined);
    },
    async readUrl(key, ttlSec) {
      const exp = Math.floor(Date.now() / 1000) + ttlSec;
      const sig = hmac(`${key}:${exp}`);
      return `${env().APP_URL}/api/media?key=${encodeURIComponent(key)}&exp=${exp}&sig=${sig}`;
    },
    async put(key, body) {
      const p = resolve(key);
      await mkdir(path.dirname(p), { recursive: true });
      await writeFile(p, body);
    },
    async writeStream(key, body) {
      const p = resolve(key);
      await mkdir(path.dirname(p), { recursive: true });
      await pipeline(body, createWriteStream(p));
      return (await stat(p)).size;
    },
    localPath(key) {
      return resolve(key);
    },
    async delete(key) {
      await rm(resolve(key), { force: true });
    },
    async downloadToFile(key, dest) {
      await copyFile(resolve(key), dest);
    },
  };
}

export function verifyLocalSignature(key: string, exp: number, sig: string): boolean {
  if (!Number.isFinite(exp) || exp < Date.now() / 1000) return false;
  const expected = hmac(`${key}:${exp}`);
  return safeEqual(expected, sig);
}
