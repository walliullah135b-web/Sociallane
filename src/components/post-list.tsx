"use client";
import Link from "next/link";
import { useUser } from "./user-context";
import { Badge, Checkbox, cx } from "./ui";
import { PlatformIcon } from "./platform";
import { StatusBadge } from "./status";
import { PostActions } from "./post-actions";
import { VideoThumb } from "./video-thumb";
import { fmtDateTime, fmtRelative } from "./format";

export function PostList({ posts, onChanged, onEdit, selectable, selected, onToggle, showTiming = "scheduled" }: {
  posts: any[];
  onChanged: () => void;
  onEdit?: (p: any) => void;
  selectable?: (p: any) => boolean;
  selected?: Set<string>;
  onToggle?: (id: string) => void;
  showTiming?: "scheduled" | "activity";
}) {
  const user = useUser();
  return (
    <ul className="divide-y divide-slate-100 dark:divide-slate-800">
      {posts.map((p) => (
        <li key={p.id} className={cx("flex gap-3 px-4 py-3 sm:px-5", selected?.has(p.id) && "bg-brand-50/60 dark:bg-brand-500/5")}>
          {selectable && (
            <div className="pt-1">{selectable(p) ? <Checkbox checked={Boolean(selected?.has(p.id))} onChange={() => onToggle?.(p.id)} label={<span className="sr-only">Select</span>} /> : <span className="inline-block w-4" />}</div>
          )}
          <Link href={`/library/${p.video?.id ?? p.videoId}`} className="hidden shrink-0 sm:block"><VideoThumb video={p.video ?? { id: p.videoId }} className="aspect-video w-28" /></Link>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <PlatformIcon platform={p.platform} className="h-4 w-4" />
              <span className="text-sm font-medium">{p.socialAccount?.displayName}</span>
              <StatusBadge status={p.status} />
              {p.aiGenerated && <Badge tone="violet">AI-assisted</Badge>}
              {p.attempts > 0 && p.status !== "PUBLISHED" && <span className="text-xs muted">attempt {p.attempts}/{p.maxAttempts}</span>}
            </div>
            <p className="mt-1 truncate text-sm">{p.title || p.caption || p.video?.title || "Untitled"}</p>
            <p className="mt-0.5 text-xs muted">
              {p.status === "PUBLISHED" && p.publishedAt ? `Published ${fmtDateTime(p.publishedAt, user.timezone)}` : `Scheduled ${fmtDateTime(p.scheduledAt, user.timezone)}`}
              {showTiming === "activity" && p.nextAttemptAt && ["SCHEDULED", "PUBLISHING"].includes(p.status) && ` · next check ${fmtRelative(p.nextAttemptAt)}`}
            </p>
            {p.lastError && p.status !== "PUBLISHED" && <p className="mt-1 text-xs text-rose-600 dark:text-rose-400">{p.lastError}</p>}
            {p.socialAccount?.status === "NEEDS_REAUTH" && <p className="mt-1 text-xs text-rose-600"><Link href="/accounts" className="underline">Reconnect {p.socialAccount.displayName}</Link> to publish.</p>}
            <div className="mt-2"><PostActions post={p} onChanged={onChanged} onEdit={onEdit} /></div>
          </div>
        </li>
      ))}
    </ul>
  );
}
