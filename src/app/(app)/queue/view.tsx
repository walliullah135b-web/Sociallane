"use client";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { api } from "@/components/api";
import { useApi } from "@/components/hooks";
import { useToast } from "@/components/toast";
import { useUser } from "@/components/user-context";
import { EditPostModal } from "@/components/post-editor";
import { PostList } from "@/components/post-list";
import { Alert, Button, Card, EmptyState, PageHeader, Skeleton, cx } from "@/components/ui";
import { STATUS_LIST, statusLabel, type PostStatus } from "@/components/status";
import * as I from "@/components/icons";

export function QueueView() {
  const user = useUser();
  const toast = useToast();
  const params = useSearchParams();
  const initial = params.get("status");
  const [status, setStatus] = useState<PostStatus | "ACTIVE">(initial && STATUS_LIST.includes(initial as PostStatus) ? (initial as PostStatus) : "ACTIVE");
  const [paused, setPaused] = useState(user.publishingPaused);
  const [edit, setEdit] = useState<any>(null);
  const filter = status === "ACTIVE" ? "SCHEDULED,PROCESSING,PUBLISHING" : status;
  const sort = ["PUBLISHED", "FAILED", "CANCELLED"].includes(status) ? "desc" : "asc";
  const { data, reload } = useApi<{ items: any[]; total: number }>(`/api/posts?status=${filter}&sort=${sort}&limit=200`, { pollMs: 10_000 });
  const dash = useApi<any>("/api/dashboard", { pollMs: 30_000 });

  const togglePause = async () => {
    try {
      const r = await api<{ affected: number; overdue: number }>("/api/publishing", { body: { paused: !paused } });
      setPaused(!paused);
      toast.success(!paused ? `Publishing paused (${r.affected} posts held)` : `Publishing resumed (${r.affected} posts released${r.overdue ? `, ${r.overdue} overdue will go out spaced by your limits` : ""})`);
      void reload();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const tabs: (PostStatus | "ACTIVE")[] = ["ACTIVE", "PROCESSING", "PUBLISHING", "FAILED", "PAUSED", "PUBLISHED", "CANCELLED"];
  return (
    <div className="animate-fade-in">
      <PageHeader
        title="Publishing queue"
        description="Live status from the background worker. A post is only marked published once the platform confirms it."
        actions={<Button variant={paused ? "primary" : "secondary"} onClick={togglePause}>{paused ? <><I.IPlay className="h-4 w-4" />Resume all publishing</> : <><I.IPause className="h-4 w-4" />Pause all publishing</>}</Button>}
      />
      {dash.data && !dash.data.worker.healthy && <div className="mb-4"><Alert tone="amber" title="Worker offline">The background worker hasn't checked in recently, so queued posts are waiting. See docs/WORKER.md.</Alert></div>}
      {paused && <div className="mb-4"><Alert tone="amber">Publishing is paused for your whole workspace.</Alert></div>}
      <div className="mb-4 flex gap-1 overflow-x-auto" role="tablist">
        {tabs.map((t) => (
          <button key={t} role="tab" aria-selected={status === t} onClick={() => setStatus(t)} className={cx("whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-medium", status === t ? "bg-slate-900 text-white dark:bg-white dark:text-slate-900" : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800")}>
            {t === "ACTIVE" ? "Up next" : statusLabel(t)}
          </button>
        ))}
      </div>
      <Card padded={false}>
        {!data ? <div className="space-y-3 p-5">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-16" />)}</div> : data.items.length === 0 ? (
          <EmptyState icon={<I.IQueue />} title="Nothing in this list" />
        ) : (
          <PostList posts={data.items} onChanged={reload} onEdit={setEdit} showTiming="activity" />
        )}
      </Card>
      <EditPostModal post={edit} onClose={() => setEdit(null)} onSaved={reload} />
    </div>
  );
}
