"use client";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "@/components/api";
import { useApi } from "@/components/hooks";
import { useToast } from "@/components/toast";
import { Alert, Badge, Button, Card, Field, Input, Modal, PageHeader, Skeleton } from "@/components/ui";
import { PlatformIcon, PLATFORM_META, PLATFORM_ORDER, type PlatformKey } from "@/components/platform";
import { AccountStatusBadge } from "@/components/status";
import { fmtRelative } from "@/components/format";

type Acc = { id: string; platform: PlatformKey; displayName: string; username: string | null; avatarUrl: string | null; status: string; statusReason: string | null; tokenExpiresAt: string | null; scopes: string[]; dailyLimit: number | null; weeklyLimit: number | null; minIntervalMinutes: number | null; consecutiveFailures: number; createdAt: string; _count: { posts: number } };
type Plat = { platform: PlatformKey; label: string; configured: boolean; requirements: string[]; metricsCostMoney: boolean };
type Resp = { accounts: Acc[]; platforms: Plat[]; defaults: { dailyLimit: number; weeklyLimit: number; minIntervalMinutes: number } };

export function AccountsView() {
  const params = useSearchParams();
  const toast = useToast();
  const { data, reload } = useApi<Resp>("/api/accounts");
  const [limits, setLimits] = useState<Acc | null>(null);
  const [form, setForm] = useState({ daily: "", weekly: "", interval: "" });
  const [disc, setDisc] = useState<Acc | null>(null);
  const [busy, setBusy] = useState(false);
  // Desktop app: sign-in finishes in the user's browser, so refresh when they come back.
  useEffect(() => {
    const onFocus = () => void reload();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [reload]);
  const connected = params.get("connected");
  const error = params.get("error");

  const patch = async (a: Acc, body: Record<string, unknown>, msg: string) => {
    try {
      const r = await api<{ resumed: number }>(`/api/accounts/${a.id}`, { method: "PATCH", body });
      toast.success(r.resumed ? `${msg}. ${r.resumed} posts resumed.` : msg);
      void reload();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  const saveLimits = async () => {
    if (!limits) return;
    const num = (s: string) => (s.trim() === "" ? null : Number(s));
    await patch(limits, { dailyLimit: num(form.daily), weeklyLimit: num(form.weekly), minIntervalMinutes: num(form.interval) }, "Limits saved");
    setLimits(null);
  };
  const disconnect = async () => {
    if (!disc) return;
    setBusy(true);
    try {
      const r = await api<{ cancelled: number; note: string | null }>(`/api/accounts/${disc.id}`, { method: "DELETE" });
      toast.success(`Disconnected. ${r.cancelled} upcoming posts cancelled.`);
      if (r.note) toast.info(r.note);
      setDisc(null);
      void reload();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="animate-fade-in">
      <PageHeader title="Connected accounts" description="Connections use each platform's official sign-in. SocialLane never sees your social media passwords, and tokens are stored encrypted." />
      <div className="mb-4 space-y-2">
        {connected && <Alert tone="green">Connected your {PLATFORM_META[connected.toUpperCase() as PlatformKey]?.label ?? connected} account.</Alert>}
        {error && <Alert tone="red" title="Connection failed">{error}</Alert>}
      </div>

      <Card title="Your accounts" padded={false}>
        {!data ? <div className="p-5"><Skeleton className="h-16" /></div> : data.accounts.length === 0 ? (
          <p className="px-5 py-8 text-center text-sm muted">No accounts connected yet. Connect one below.</p>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {data.accounts.map((a) => (
              <li key={a.id} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center">
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  {a.avatarUrl ? <img src={a.avatarUrl} alt="" className="h-10 w-10 rounded-full object-cover" referrerPolicy="no-referrer" /> : <div className="flex h-10 w-10 items-center justify-center rounded-full bg-slate-100 dark:bg-slate-800"><PlatformIcon platform={a.platform} className="h-5 w-5" /></div>}
                  <div className="min-w-0">
                    <p className="flex items-center gap-2 font-medium"><PlatformIcon platform={a.platform} />{a.displayName}{a.username && <span className="text-sm font-normal muted">@{a.username}</span>}</p>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs muted">
                      <AccountStatusBadge status={a.status} />
                      <span>{a._count.posts} upcoming</span>
                      <span>· limits {a.dailyLimit ?? data.defaults.dailyLimit}/day, {a.weeklyLimit ?? data.defaults.weeklyLimit}/week, {a.minIntervalMinutes ?? data.defaults.minIntervalMinutes} min apart</span>
                      <span>· connected {fmtRelative(a.createdAt)}</span>
                    </div>
                    {a.statusReason && a.status !== "ACTIVE" && <p className="mt-1 text-xs text-rose-600 dark:text-rose-400">{a.statusReason}</p>}
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {a.status === "NEEDS_REAUTH" && <a href={`/api/oauth/${a.platform.toLowerCase()}/start`}><Button size="sm">Reconnect</Button></a>}
                  {a.status === "ACTIVE" && <Button size="sm" variant="secondary" onClick={() => patch(a, { status: "PAUSED" }, "Account paused")}>Pause</Button>}
                  {a.status === "PAUSED" && <Button size="sm" variant="secondary" onClick={() => patch(a, { status: "ACTIVE" }, "Account resumed")}>Resume</Button>}
                  <Button size="sm" variant="secondary" onClick={() => (setLimits(a), setForm({ daily: a.dailyLimit?.toString() ?? "", weekly: a.weeklyLimit?.toString() ?? "", interval: a.minIntervalMinutes?.toString() ?? "" }))}>Limits</Button>
                  <Button size="sm" variant="ghost" onClick={() => setDisc(a)}>Disconnect</Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <h2 className="mb-3 mt-8 text-lg font-semibold">Connect a platform</h2>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {PLATFORM_ORDER.map((p) => {
          const info = data?.platforms.find((x) => x.platform === p);
          return (
            <Card key={p}>
              <div className="flex items-center gap-3">
                <PlatformIcon platform={p} className="h-7 w-7" />
                <div className="flex-1"><p className="font-semibold">{PLATFORM_META[p].label}</p>{info && !info.configured && <Badge tone="amber">Not set up on this server</Badge>}</div>
                {info?.configured ? <a href={`/api/oauth/${p.toLowerCase()}/start`}><Button size="sm">Connect</Button></a> : <Button size="sm" disabled>Connect</Button>}
              </div>
              {info && (
                <details className="mt-3 text-sm">
                  <summary className="cursor-pointer muted">What you need</summary>
                  <ul className="mt-2 list-disc space-y-1 pl-5 muted">{info.requirements.map((r, i) => <li key={i}>{r}</li>)}</ul>
                  {!info.configured && <p className="mt-2 text-xs muted">The administrator must add this platform's developer app credentials (see docs/OAUTH_SETUP.md) before it can be connected.</p>}
                </details>
              )}
            </Card>
          );
        })}
      </div>

      <Modal open={Boolean(limits)} onClose={() => setLimits(null)} title={`Posting limits · ${limits?.displayName ?? ""}`} footer={<><Button variant="secondary" onClick={() => setLimits(null)}>Cancel</Button><Button onClick={saveLimits}>Save</Button></>}>
        <p className="mb-4 text-sm muted">Leave a field empty to use your defaults from Settings. SocialLane also applies each platform's own published limits, which you can't raise here.</p>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Posts per day" htmlFor="l-d" hint={`Default ${data?.defaults.dailyLimit}`}><Input id="l-d" type="number" min={1} max={50} value={form.daily} onChange={(e) => setForm({ ...form, daily: e.target.value })} /></Field>
          <Field label="Posts per week" htmlFor="l-w" hint={`Default ${data?.defaults.weeklyLimit}`}><Input id="l-w" type="number" min={1} max={300} value={form.weekly} onChange={(e) => setForm({ ...form, weekly: e.target.value })} /></Field>
          <Field label="Minutes between posts" htmlFor="l-i" hint={`Default ${data?.defaults.minIntervalMinutes}`}><Input id="l-i" type="number" min={5} max={1440} value={form.interval} onChange={(e) => setForm({ ...form, interval: e.target.value })} /></Field>
        </div>
      </Modal>
      <Modal open={Boolean(disc)} onClose={() => setDisc(null)} title={`Disconnect ${disc?.displayName ?? ""}?`} footer={<><Button variant="secondary" onClick={() => setDisc(null)}>Cancel</Button><Button variant="danger" loading={busy} onClick={disconnect}>Disconnect</Button></>}>
        <p className="text-sm muted">We'll revoke SocialLane's access where the platform supports it and delete the stored tokens. Upcoming posts for this account will be cancelled. Your publishing history stays.</p>
      </Modal>
    </div>
  );
}
