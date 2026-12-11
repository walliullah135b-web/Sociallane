"use client";
import { useApi } from "@/components/hooks";
import { Alert, Card, PageHeader, Skeleton } from "@/components/ui";
import { PlatformIcon } from "@/components/platform";
import { statusLabel } from "@/components/status";
import { fmtRelative } from "@/components/format";

export function AdminView() {
  const { data, error } = useApi<any>("/api/admin/overview", { pollMs: 30_000 });
  if (error) return <Alert tone="red">{error}</Alert>;
  return (
    <div className="animate-fade-in">
      <PageHeader title="Admin" description="Aggregate operational health. Admins can't view other users' content or tokens." />
      {!data ? <Skeleton className="h-40" /> : (
        <div className="grid gap-6 lg:grid-cols-3">
          <Card title="Users"><p className="text-3xl font-semibold">{data.users}</p><p className="text-sm muted">{data.verified} verified</p></Card>
          <Card title="Posts by status">
            <ul className="space-y-1 text-sm">{data.posts.map((p: any) => <li key={p.status} className="flex justify-between"><span>{statusLabel(p.status)}</span><span className="tabular-nums">{p._count}</span></li>)}</ul>
          </Card>
          <Card title="Last 24 hours">
            <p className="text-sm">{data.jobsFailed} background jobs failed</p>
            <ul className="mt-2 space-y-1 text-sm">{data.failed24h.length === 0 ? <li className="muted">No failed posts</li> : data.failed24h.map((f: any) => <li key={f.platform} className="flex items-center gap-2"><PlatformIcon platform={f.platform} />{f._count} failed</li>)}</ul>
          </Card>
          {data.disk && (
            <Card title="Server disk" className="lg:col-span-3">
              <DiskBar disk={data.disk} />
              <p className="mt-2 text-sm muted">
                New uploads are refused when less than {gb(data.disk.reserveBytes)} GB would remain free.{" "}
                {data.retentionDays ? `Video files are deleted ${data.retentionDays} days after their last post finishes.` : "Automatic retention is off (VIDEO_RETENTION_DAYS=0)."}
              </p>
            </Card>
          )}
          <Card title="Workers" className="lg:col-span-3">
            {data.workers.length === 0 ? <Alert tone="amber">No worker has ever checked in. Start one with `npm run worker` (see docs/WORKER.md).</Alert> : (
              <ul className="space-y-1 text-sm">{data.workers.map((w: any) => <li key={w.id} className="flex justify-between"><span className="font-mono text-xs">{w.id}</span><span className={Date.now() - +new Date(w.lastBeatAt) < 300_000 ? "text-emerald-600" : "text-rose-600"}>{fmtRelative(w.lastBeatAt)}</span></li>)}</ul>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}

const gb = (b: number) => (b / 1024 ** 3).toFixed(1);

function DiskBar({ disk }: { disk: { totalBytes: number; freeBytes: number; reserveBytes: number; videoBytes: number } }) {
  const used = disk.totalBytes - disk.freeBytes;
  const pct = disk.totalBytes ? Math.round((used / disk.totalBytes) * 100) : 0;
  const low = disk.freeBytes < disk.reserveBytes * 2;
  return (
    <div>
      <div className="flex justify-between text-sm">
        <span>{gb(used)} GB used of {gb(disk.totalBytes)} GB ({gb(disk.videoBytes)} GB videos)</span>
        <span className={low ? "font-medium text-rose-600" : "muted"}>{gb(disk.freeBytes)} GB free</span>
      </div>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Disk used">
        <div className={low ? "h-full bg-rose-500" : "h-full bg-indigo-500"} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}
