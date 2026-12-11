"use client";
import Link from "next/link";
import { useCallback, useRef, useState, type DragEvent } from "react";
import { useApi } from "@/components/hooks";
import { uploadVideo, hasResumableUpload } from "@/components/uploader";
import { Alert, Badge, Button, Card, Field, PageHeader, Select, cx } from "@/components/ui";
import { fmtBytes } from "@/components/format";
import * as I from "@/components/icons";

const EXT = ["mp4", "mov", "m4v", "webm"];
type Item = { id: string; file: File; state: "queued" | "uploading" | "done" | "error" | "cancelled"; loaded: number; error?: string; videoId?: string; resumable: boolean; ctrl?: AbortController };

export function UploadView({ maxMb }: { maxMb: number }) {
  const { data: folders } = useApi<{ folders: { id: string; name: string }[] }>("/api/folders");
  const [folderId, setFolderId] = useState("");
  const [items, setItems] = useState<Item[]>([]);
  const [drag, setDrag] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const running = useRef(0);

  const update = (id: string, patch: Partial<Item>) => setItems((xs) => xs.map((x) => (x.id === id ? { ...x, ...patch } : x)));

  const start = useCallback(
    async (item: Item) => {
      const ctrl = new AbortController();
      update(item.id, { state: "uploading", ctrl, error: undefined });
      running.current++;
      try {
        const { videoId } = await uploadVideo(item.file, {
          folderId: folderId || null,
          signal: ctrl.signal,
          onProgress: (p) => update(item.id, { loaded: p.loaded }),
        });
        update(item.id, { state: "done", videoId, loaded: item.file.size });
      } catch (e) {
        const err = e as Error;
        update(item.id, err.name === "AbortError" ? { state: "cancelled" } : { state: "error", error: err.message, resumable: hasResumableUpload(item.file) });
      } finally {
        running.current--;
      }
    },
    [folderId],
  );

  const addFiles = (files: FileList | File[]) => {
    const next: Item[] = [];
    for (const file of Array.from(files)) {
      const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
      const id = `${file.name}-${file.size}-${file.lastModified}-${Math.random()}`;
      let error: string | undefined;
      if (!EXT.includes(ext)) error = `Unsupported file type .${ext}. Use MP4, MOV, M4V or WebM.`;
      else if (file.size > maxMb * 1024 * 1024) error = `File is larger than the ${maxMb} MB limit.`;
      else if (file.size === 0) error = "File is empty.";
      next.push({ id, file, state: error ? "error" : "queued", loaded: 0, error, resumable: hasResumableUpload(file) });
    }
    setItems((xs) => [...xs, ...next]);
    // Upload up to 2 files at a time; each multipart upload already sends parts in parallel.
    const queue = next.filter((n) => n.state === "queued");
    const pump = async () => {
      while (queue.length) {
        if (running.current >= 2) {
          await new Promise((r) => setTimeout(r, 400));
          continue;
        }
        void start(queue.shift()!);
        await new Promise((r) => setTimeout(r, 50));
      }
    };
    void pump();
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDrag(false);
    if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files);
  };

  const done = items.filter((i) => i.state === "done");

  return (
    <div className="animate-fade-in">
      <PageHeader title="Upload videos" description={`MP4, MOV, M4V or WebM up to ${maxMb >= 1024 ? `${(maxMb / 1024).toFixed(1)} GB` : `${maxMb} MB`} each. Files go straight to secure storage, and large files upload in resumable chunks.`} />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <div
            onDragOver={(e) => (e.preventDefault(), setDrag(true))}
            onDragLeave={() => setDrag(false)}
            onDrop={onDrop}
            className={cx("flex flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-14 text-center transition-colors", drag ? "border-brand-500 bg-brand-50 dark:bg-brand-500/10" : "border-slate-300 bg-white dark:border-slate-700 dark:bg-slate-900")}
          >
            <div className="rounded-full bg-brand-50 p-3 text-brand-600 dark:bg-brand-500/10"><I.IUpload className="h-7 w-7" /></div>
            <p className="mt-4 font-medium">Drag and drop videos here</p>
            <p className="mt-1 text-sm muted">or</p>
            <Button className="mt-3" onClick={() => input.current?.click()}>Choose files</Button>
            <input ref={input} type="file" accept="video/mp4,video/quicktime,video/x-m4v,video/webm,.mp4,.mov,.m4v,.webm" multiple className="hidden" onChange={(e) => (e.target.files && addFiles(e.target.files), (e.target.value = ""))} />
          </div>

          {items.length > 0 && (
            <Card className="mt-6" title={`Uploads (${done.length}/${items.length} complete)`} padded={false}>
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {items.map((it) => {
                  const pct = it.file.size ? Math.round((it.loaded / it.file.size) * 100) : 0;
                  return (
                    <li key={it.id} className="px-5 py-3">
                      <div className="flex items-center gap-3">
                        <I.ILibrary className="h-5 w-5 shrink-0 text-slate-400" />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium">{it.file.name}</p>
                          <p className="text-xs muted">{fmtBytes(it.file.size)}{it.state === "uploading" && ` · ${pct}%`}</p>
                        </div>
                        {it.state === "done" && <><Badge tone="green">Uploaded</Badge><Link href={`/library/${it.videoId}`} className="link text-sm">Open</Link></>}
                        {it.state === "uploading" && <Button size="sm" variant="ghost" onClick={() => it.ctrl?.abort()}>Cancel</Button>}
                        {it.state === "queued" && <Badge>Queued</Badge>}
                        {it.state === "cancelled" && <><Badge>Cancelled</Badge><Button size="sm" variant="secondary" onClick={() => start(it)}>{it.resumable || hasResumableUpload(it.file) ? "Resume" : "Retry"}</Button></>}
                        {it.state === "error" && EXT.includes(it.file.name.split(".").pop()?.toLowerCase() ?? "") && it.file.size <= maxMb * 1048576 && it.file.size > 0 && (
                          <Button size="sm" variant="secondary" onClick={() => start(it)}>{hasResumableUpload(it.file) ? "Resume" : "Retry"}</Button>
                        )}
                      </div>
                      {(it.state === "uploading" || (it.loaded > 0 && it.state !== "done")) && (
                        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={`Uploading ${it.file.name}`}>
                          <div className="h-full rounded-full bg-brand-600 transition-[width]" style={{ width: `${pct}%` }} />
                        </div>
                      )}
                      {it.error && <p className="mt-1.5 text-xs text-rose-600">{it.error}</p>}
                    </li>
                  );
                })}
              </ul>
            </Card>
          )}
        </div>

        <div className="space-y-4">
          <Card title="Options">
            <Field label="Save to folder" htmlFor="folder">
              <Select id="folder" value={folderId} onChange={(e) => setFolderId(e.target.value)}>
                <option value="">No folder</option>
                {folders?.folders.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
              </Select>
            </Field>
          </Card>
          <Card title="What happens next">
            <ol className="list-decimal space-y-2 pl-4 text-sm muted">
              <li>We check the file is a real video and read its length, resolution and aspect ratio.</li>
              <li>A thumbnail is created, and you can generate AI titles and captions from the footage.</li>
              <li>You choose platforms and times, review everything, and approve. Nothing posts without your approval.</li>
            </ol>
          </Card>
          {done.length > 0 && <Alert tone="green" title={`${done.length} uploaded`}>Open a video to generate captions and schedule it, or use the <Link href="/bulk" className="underline">Bulk Scheduler</Link> for many at once.</Alert>}
        </div>
      </div>
    </div>
  );
}
