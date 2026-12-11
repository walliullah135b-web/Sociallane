"use client";
import { useState } from "react";
import { api } from "@/components/api";
import { useApi } from "@/components/hooks";
import { useToast } from "@/components/toast";
import { useUser } from "@/components/user-context";
import { Alert, Button, Card, EmptyState, PageHeader, Select, Skeleton } from "@/components/ui";
import { PlatformIcon, PLATFORM_META, PLATFORM_ORDER } from "@/components/platform";
import { StatusBadge } from "@/components/status";
import { fmtDateTime, fmtRelative } from "@/components/format";
import * as I from "@/components/icons";

const n = (v: number | null | undefined) => (v == null ? "–" : new Intl.NumberFormat(undefined, { notation: v >= 10000 ? "compact" : "standard" }).format(v));

export function AnalyticsView() {
  const user = useUser();
  const toast = useToast();
  const [platform, setPlatform] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [refreshing, setRefreshing] = useState<string | null>(null);
  const qs = new URLSearchParams({ page: String(page) });
  if (platform) qs.set("platform", platform);
  if (status) qs.set("status", status);
  const { data, reload } = useApi<{ items: any[]; total: number; totals: { platform: string; status: string; _count: number }[] }>(`/api/analytics?${qs}`);

  const refresh = async (id: string) => {
    setRefreshing(id);
    try {
      const r = await api<{ metrics: any }>(`/api/posts/${id}/metrics`, { method: "POST" });
      if (!r.metrics) toast.info("The platform didn't return metrics for this post.");
      void reload();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setRefreshing(null);
    }
  };
  const total = (p: string, s: string) => data?.totals.find((t) => t.platform === p && t.status === s)?._count ?? 0;

  return (
    <div className="animate-fade-in">
      <PageHeader title="Analytics" description="Publishing history and engagement as reported by each platform's API. Missing numbers mean the platform didn't provide them; nothing is estimated." />
      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {PLATFORM_ORDER.map((p) => (
          <div key={p} className="card p-4">
            <p className="flex items-center gap-2 text-sm font-medium"><PlatformIcon platform={p} />{PLATFORM_META[p].label}</p>
            {data ? <p className="mt-2 text-2xl font-semibold tabular-nums">{total(p, "PUBLISHED")}<span className="ml-1 text-sm font-normal muted">published</span></p> : <Skeleton className="mt-2 h-8" />}
            {data && total(p, "FAILED") > 0 && <p className="text-xs text-rose-600">{total(p, "FAILED")} failed</p>}
          </div>
        ))}
      </div>
      <Alert tone="blue">Metrics refresh automatically every few hours for YouTube, Facebook, Instagram and TikTok. X charges per API read, so X metrics are only fetched when you click refresh.</Alert>
      <div className="my-4 flex flex-wrap gap-2">
        <Select value={platform} onChange={(e) => (setPlatform(e.target.value), setPage(1))} className="w-auto" aria-label="Platform">
          <option value="">All platforms</option>
          {PLATFORM_ORDER.map((p) => <option key={p} value={p}>{PLATFORM_META[p].label}</option>)}
        </Select>
        <Select value={status} onChange={(e) => (setStatus(e.target.value), setPage(1))} className="w-auto" aria-label="Status">
          <option value="">Published and failed</option><option value="PUBLISHED">Published</option><option value="FAILED">Failed</option>
        </Select>
      </div>
      <Card padded={false}>
        {!data ? <div className="p-5"><Skeleton className="h-40" /></div> : data.items.length === 0 ? (
          <EmptyState icon={<I.IChart />} title="No publishing history yet" description="Published and failed posts will appear here." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead className="border-b border-slate-200 text-left text-xs uppercase tracking-wide muted dark:border-slate-800">
                <tr><th className="px-5 py-2.5 font-medium">Post</th><th className="px-3 py-2.5 font-medium">Date</th><th className="px-3 py-2.5 text-right font-medium">Views</th><th className="px-3 py-2.5 text-right font-medium">Likes</th><th className="px-3 py-2.5 text-right font-medium">Comments</th><th className="px-3 py-2.5 text-right font-medium">Shares</th><th className="px-5 py-2.5" /></tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {data.items.map((p) => {
                  const m = p.metrics[0];
                  return (
                    <tr key={p.id}>
                      <td className="max-w-xs px-5 py-3">
                        <div className="flex items-center gap-2"><PlatformIcon platform={p.platform} /><span className="truncate font-medium">{p.title || p.caption || p.video?.title}</span></div>
                        <div className="mt-0.5 flex items-center gap-2 text-xs muted">{p.socialAccount.displayName}<StatusBadge status={p.status} /></div>
                        {p.status === "FAILED" && p.lastError && <p className="mt-1 truncate text-xs text-rose-600" title={p.lastError}>{p.lastError}</p>}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 muted">{fmtDateTime(p.publishedAt ?? p.updatedAt, user.timezone, "d LLL yyyy")}</td>
                      <td className="px-3 py-3 text-right tabular-nums">{n(m?.views)}</td>
                      <td className="px-3 py-3 text-right tabular-nums">{n(m?.likes)}</td>
                      <td className="px-3 py-3 text-right tabular-nums">{n(m?.comments)}</td>
                      <td className="px-3 py-3 text-right tabular-nums">{n(m?.shares)}</td>
                      <td className="whitespace-nowrap px-5 py-3 text-right">
                        {p.status === "PUBLISHED" && (
                          <div className="flex items-center justify-end gap-2">
                            {m && <span className="text-xs muted" title="When the platform last reported these numbers">{fmtRelative(m.fetchedAt)}</span>}
                            <Button size="sm" variant="ghost" onClick={() => refresh(p.id)} loading={refreshing === p.id} aria-label="Refresh metrics"><I.IRefresh className="h-3.5 w-3.5" /></Button>
                            {p.remoteUrl && <a href={p.remoteUrl} target="_blank" rel="noreferrer" className="text-brand-600" aria-label="Open on platform"><I.IExternal className="h-4 w-4" /></a>}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {data && data.total > 50 && (
        <div className="mt-4 flex items-center justify-center gap-2">
          <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
          <span className="text-sm muted">Page {page} of {Math.ceil(data.total / 50)}</span>
          <Button size="sm" variant="secondary" disabled={page * 50 >= data.total} onClick={() => setPage(page + 1)}>Next</Button>
        </div>
      )}
    </div>
  );
}
