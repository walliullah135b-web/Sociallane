"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { DateTime } from "luxon";
import { useApi } from "@/components/hooks";
import { useUser } from "@/components/user-context";
import { Alert, Card, EmptyState, PageHeader, Skeleton, Button } from "@/components/ui";
import { PlatformIcon, type PlatformKey } from "@/components/platform";
import { StatusBadge, AccountStatusBadge } from "@/components/status";
import { fmtDateTime, fmtRelative } from "@/components/format";
import * as I from "@/components/icons";

const EVENT_LABEL: Record<string, string> = {
  published: "Published",
  preflight_failed: "Blocked before publishing",
  error_permanent: "Failed",
  error_auth: "Account needs reconnecting",
  error_unknown_outcome: "Outcome unknown, check the platform",
  paused: "Paused",
  needs_approval: "Needs approval",
};

function Stat({ label, value, href, tone }: { label: string; value: number | undefined; href: string; tone?: string }) {
  return (
    <Link href={href} className="card block p-4 transition-shadow hover:shadow-md">
      <p className="text-xs font-medium uppercase tracking-wide muted">{label}</p>
      {value === undefined ? <Skeleton className="mt-2 h-8 w-12" /> : <p className={`mt-1 text-3xl font-semibold tabular-nums ${tone ?? ""}`}>{value}</p>}
    </Link>
  );
}

function MonthlyChart({ data }: { data: { month: string; published: number; failed: number; scheduled: number }[] }) {
  const max = Math.max(1, ...data.map((d) => d.published + d.failed + d.scheduled));
  const series = [
    { key: "published" as const, label: "Published", cls: "bg-emerald-500" },
    { key: "scheduled" as const, label: "Scheduled", cls: "bg-brand-500" },
    { key: "failed" as const, label: "Failed", cls: "bg-rose-500" },
  ];
  return (
    <div>
      <div className="flex h-44 items-end gap-3" role="img" aria-label="Posts per month for the last six months">
        {data.map((d) => {
          const total = d.published + d.failed + d.scheduled;
          return (
            <div key={d.month} className="flex flex-1 flex-col items-center gap-2">
              <span className="text-xs tabular-nums muted">{total || ""}</span>
              <div className="flex w-full max-w-12 flex-col-reverse overflow-hidden rounded-md bg-slate-100 dark:bg-slate-800" style={{ height: `${Math.max(4, (total / max) * 128)}px` }} title={`${d.published} published, ${d.scheduled} scheduled, ${d.failed} failed`}>
                {series.map((s) => d[s.key] > 0 && <div key={s.key} className={s.cls} style={{ height: `${(d[s.key] / total) * 100}%` }} />)}
              </div>
              <span className="text-xs muted">{DateTime.fromFormat(d.month, "yyyy-LL").toFormat("LLL")}</span>
            </div>
          );
        })}
      </div>
      <div className="mt-4 flex flex-wrap gap-4 text-xs muted">
        {series.map((s) => <span key={s.key} className="inline-flex items-center gap-1.5"><span className={`h-2.5 w-2.5 rounded-sm ${s.cls}`} />{s.label}</span>)}
      </div>
    </div>
  );
}

export function DashboardView() {
  const user = useUser();
  const params = useSearchParams();
  const { data, error } = useApi<any>("/api/dashboard", { pollMs: 30_000 });
  const s = data?.stats;

  return (
    <div className="animate-fade-in">
      <PageHeader
        title={`Hi ${user.name?.split(" ")[0] || "there"}`}
        description={`Times are shown in ${user.timezone}.`}
        actions={<Link href="/upload"><Button><I.IUpload className="h-4 w-4" />Upload videos</Button></Link>}
      />
      <div className="space-y-4">
        {params.get("verified") && <Alert tone="green">Your email is verified. You're ready to go.</Alert>}
        {error && <Alert tone="red">{error}</Alert>}
        {data?.publishingPaused && <Alert tone="amber" title="Publishing is paused">Nothing will be published until you resume it in <Link href="/settings" className="underline">Settings</Link>.</Alert>}
        {data && !data.worker.healthy && (
          <Alert tone="amber" title="The publishing worker isn't running">
            Scheduled posts will wait until the worker is back. {data.worker.lastBeatAt ? `Last seen ${fmtRelative(data.worker.lastBeatAt)}.` : "It hasn't checked in yet."} See docs/WORKER.md.
          </Alert>
        )}
        {data?.accounts.some((a: any) => a.status === "NEEDS_REAUTH") && (
          <Alert tone="red" title="An account needs reconnecting">Its posts are paused until you reconnect it on <Link href="/accounts" className="underline">Connected Accounts</Link>.</Alert>
        )}
      </div>

      <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Stat label="Videos" value={s?.videos} href="/library" />
        <Stat label="Scheduled" value={s?.scheduled} href="/scheduled" tone="text-brand-600 dark:text-brand-400" />
        <Stat label="Awaiting approval" value={s?.awaitingApproval} href="/scheduled?status=AWAITING_APPROVAL" tone={s?.awaitingApproval ? "text-amber-600" : ""} />
        <Stat label="Published" value={s?.published} href="/analytics" tone="text-emerald-600" />
        <Stat label="Failed" value={s?.failed} href="/queue?status=FAILED" tone={s?.failed ? "text-rose-600" : ""} />
        <Stat label="Accounts" value={s?.accounts} href="/accounts" />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <Card title="Upcoming posts" action={<Link href="/calendar" className="link text-sm">Calendar</Link>} className="lg:col-span-2" padded={false}>
          {!data ? (
            <div className="space-y-3 p-5">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-12" />)}</div>
          ) : data.upcoming.length === 0 ? (
            <EmptyState icon={<I.ICalendar />} title="Nothing scheduled yet" description="Upload a video, review its AI suggestions and pick your platforms and times." action={<Link href="/upload"><Button size="sm">Upload a video</Button></Link>} />
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.upcoming.map((p: any) => (
                <li key={p.id}>
                  <Link href={`/library/${p.videoId}`} className="flex items-center gap-3 px-5 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/50">
                    <PlatformIcon platform={p.platform as PlatformKey} className="h-5 w-5" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{p.title || p.caption || "Untitled"}</p>
                      <p className="text-xs muted">{p.socialAccount.displayName} · {fmtDateTime(p.scheduledAt, user.timezone, "EEE d LLL, HH:mm")}</p>
                    </div>
                    <StatusBadge status={p.status} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Monthly overview">{data ? <MonthlyChart data={data.monthly} /> : <Skeleton className="h-44" />}</Card>

        <Card title="Recent activity" action={<Link href="/queue" className="link text-sm">Queue</Link>} className="lg:col-span-2" padded={false}>
          {data && data.recent.length === 0 && <p className="px-5 py-8 text-center text-sm muted">No publishing activity yet.</p>}
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {data?.recent.map((l: any) => (
              <li key={l.id} className="flex items-start gap-3 px-5 py-3">
                <PlatformIcon platform={l.post.platform} className="mt-0.5 h-4 w-4" />
                <div className="min-w-0 flex-1 text-sm">
                  <p><span className="font-medium">{EVENT_LABEL[l.event] ?? l.event}</span> · <span className="muted">{l.post.title || l.post.caption?.slice(0, 60) || "Untitled"}</span></p>
                  {l.message && <p className="mt-0.5 line-clamp-2 text-xs muted">{l.message}</p>}
                </div>
                <span className="whitespace-nowrap text-xs muted">{fmtRelative(l.createdAt)}</span>
              </li>
            ))}
          </ul>
        </Card>

        <Card title="Accounts" action={<Link href="/accounts" className="link text-sm">Manage</Link>} padded={false}>
          {data && data.accounts.length === 0 && <EmptyState title="No accounts connected" description="Connect a channel to start publishing." action={<Link href="/accounts"><Button size="sm">Connect</Button></Link>} />}
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {data?.accounts.map((a: any) => (
              <li key={a.id} className="flex items-center gap-3 px-5 py-3">
                <PlatformIcon platform={a.platform} className="h-5 w-5" />
                <span className="flex-1 truncate text-sm">{a.displayName}</span>
                <AccountStatusBadge status={a.status} />
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </div>
  );
}
