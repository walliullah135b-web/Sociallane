"use client";
import { api } from "./api";

type Plan =
  | { mode: "multipart"; uploadId: string; partSize: number; parts: { partNumber: number; url: string }[] }
  | { mode: "single"; url: string; method: "PUT"; headers: Record<string, string> };

export type UploadProgress = { loaded: number; total: number };

const RESUME_KEY = "sl_uploads_v1";
const RESUME_TTL_MS = 5.5 * 3600_000; // presigned part URLs live 6h
type ResumeRecord = { videoId: string; plan: Plan; done: Record<number, string>; at: number };

function fileKey(f: File) {
  return `${f.name}:${f.size}:${f.lastModified}`;
}
function loadResume(): Record<string, ResumeRecord> {
  try {
    const all = JSON.parse(localStorage.getItem(RESUME_KEY) ?? "{}") as Record<string, ResumeRecord>;
    for (const k of Object.keys(all)) if (Date.now() - all[k].at > RESUME_TTL_MS) delete all[k];
    return all;
  } catch {
    return {};
  }
}
function saveResume(key: string, rec: ResumeRecord | null) {
  try {
    const all = loadResume();
    if (rec) all[key] = rec;
    else delete all[key];
    localStorage.setItem(RESUME_KEY, JSON.stringify(all));
  } catch {}
}

function put(url: string, body: Blob, headers: Record<string, string>, onProgress: (loaded: number) => void, signal: AbortSignal): Promise<{ etag: string | null }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e) => onProgress(e.loaded);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve({ etag: xhr.getResponseHeader("ETag") });
      else {
        let msg = `Upload failed (HTTP ${xhr.status})`;
        try {
          msg = JSON.parse(xhr.responseText)?.error?.message ?? msg;
        } catch {}
        reject(Object.assign(new Error(msg), { status: xhr.status }));
      }
    };
    xhr.onerror = () => reject(Object.assign(new Error("Network error during upload"), { status: 0 }));
    xhr.onabort = () => reject(new DOMException("Upload cancelled", "AbortError"));
    signal.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.send(body);
  });
}

async function withRetry<T>(fn: () => Promise<T>, signal: AbortSignal, tries = 4): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (e) {
      const status = (e as { status?: number }).status ?? 0;
      const retryable = status === 0 || status >= 500 || status === 429;
      if (signal.aborted || !retryable || i >= tries - 1) throw e;
      await new Promise((r) => setTimeout(r, 1000 * 2 ** i + Math.random() * 500));
    }
  }
}

/**
 * Uploads a file straight to storage (S3/R2 presigned URLs, or the app's own endpoint with
 * local storage). Large files use multipart with per-part retries and can resume after a
 * page reload for ~5 hours, as long as the same file is chosen again.
 */
export async function uploadVideo(
  file: File,
  opts: { folderId?: string | null; replaceVideoId?: string; onProgress: (p: UploadProgress) => void; signal: AbortSignal },
): Promise<{ videoId: string; resumed: boolean }> {
  const key = `${opts.replaceVideoId ?? "new"}:${fileKey(file)}`;
  let rec = loadResume()[key];
  const resumed = Boolean(rec);
  if (!rec) {
    const contentType = file.type || (file.name.toLowerCase().endsWith(".mov") ? "video/quicktime" : "video/mp4");
    const init = await api<{ videoId: string; plan: Plan }>(opts.replaceVideoId ? `/api/videos/${opts.replaceVideoId}/replace` : "/api/videos", {
      body: { filename: file.name, size: file.size, contentType, folderId: opts.folderId ?? null },
    });
    rec = { videoId: init.videoId, plan: init.plan, done: {}, at: Date.now() };
    if (init.plan.mode === "multipart") saveResume(key, rec);
  }
  const { plan, videoId } = rec;

  if (plan.mode === "single") {
    await withRetry(() => put(plan.url, file, plan.headers, (l) => opts.onProgress({ loaded: l, total: file.size }), opts.signal), opts.signal);
    await api(`/api/videos/${videoId}/complete`, { body: {} });
    return { videoId, resumed };
  }

  const loaded: Record<number, number> = {};
  for (const n of Object.keys(rec.done)) loaded[Number(n)] = Math.min(plan.partSize, file.size - (Number(n) - 1) * plan.partSize);
  const report = () => opts.onProgress({ loaded: Object.values(loaded).reduce((a, b) => a + b, 0), total: file.size });
  report();

  const pending = plan.parts.filter((p) => !rec!.done[p.partNumber]);
  let cursor = 0;
  const worker = async () => {
    while (cursor < pending.length) {
      const part = pending[cursor++];
      const start = (part.partNumber - 1) * plan.partSize;
      const blob = file.slice(start, Math.min(start + plan.partSize, file.size));
      const { etag } = await withRetry(
        () => put(part.url, blob, {}, (l) => ((loaded[part.partNumber] = l), report()), opts.signal),
        opts.signal,
      );
      if (!etag) throw new Error("Storage did not return an ETag. The bucket's CORS policy must expose the ETag header (see docs/DEPLOYMENT.md).");
      rec!.done[part.partNumber] = etag;
      loaded[part.partNumber] = blob.size;
      saveResume(key, rec!);
      report();
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, pending.length) }, worker));
  const parts = Object.entries(rec.done).map(([n, etag]) => ({ partNumber: Number(n), etag })).sort((a, b) => a.partNumber - b.partNumber);
  await api(`/api/videos/${videoId}/complete`, { body: { parts } });
  saveResume(key, null);
  return { videoId, resumed };
}

export function hasResumableUpload(file: File, replaceVideoId?: string) {
  return Boolean(loadResume()[`${replaceVideoId ?? "new"}:${fileKey(file)}`]);
}
