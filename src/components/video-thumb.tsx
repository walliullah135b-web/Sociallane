"use client";
import { useState } from "react";
import { cx } from "./ui";
import { fmtDuration } from "./format";
import * as I from "./icons";

export function VideoThumb({ video, className }: { video: { id: string; thumbnailKey?: string | null; durationSec?: number | null; status?: string; deletedAt?: string | null; width?: number | null; height?: number | null }; className?: string }) {
  const [broken, setBroken] = useState(false);
  const show = video.thumbnailKey && !broken && !video.deletedAt;
  return (
    <div className={cx("relative overflow-hidden rounded-lg bg-slate-200 dark:bg-slate-800", className ?? "aspect-video")}>
      {show ? (
        <img src={`/api/videos/${video.id}/thumbnail`} alt="" loading="lazy" className="h-full w-full object-cover" onError={() => setBroken(true)} />
      ) : (
        <div className="flex h-full w-full items-center justify-center text-slate-400"><I.ILibrary className="h-8 w-8" /></div>
      )}
      {video.durationSec != null && <span className="absolute bottom-1.5 right-1.5 rounded bg-black/70 px-1.5 py-0.5 text-[11px] font-medium text-white tabular-nums">{fmtDuration(video.durationSec)}</span>}
    </div>
  );
}

export function VideoStatusBadge({ status, aiStatus }: { status: string; aiStatus?: string }) {
  if (status === "READY") {
    if (aiStatus === "QUEUED" || aiStatus === "RUNNING") return <span className="inline-flex items-center gap-1 text-xs text-violet-600 dark:text-violet-300"><I.ISparkles className="h-3.5 w-3.5" />Analyzing</span>;
    return null;
  }
  const m: Record<string, string> = { UPLOADING: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300", PROCESSING: "bg-sky-50 text-sky-700 dark:bg-sky-500/10 dark:text-sky-300", FAILED: "bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300" };
  const label: Record<string, string> = { UPLOADING: "Uploading", PROCESSING: "Processing", FAILED: "Failed" };
  return <span className={cx("rounded-full px-2 py-0.5 text-xs font-medium", m[status])}>{label[status] ?? status}</span>;
}
