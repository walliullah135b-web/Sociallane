"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import { DateTime } from "luxon";
import { api } from "@/components/api";
import { useApi } from "@/components/hooks";
import { useToast } from "@/components/toast";
import { useUser } from "@/components/user-context";
import { PlatformOptions, VerdictList, cleanOptions, defaultOptions, useAccounts, type Options, type Verdict } from "@/components/post-editor";
import { Alert, Button, Card, Checkbox, Field, Input, Modal, PageHeader, Select, cx } from "@/components/ui";
import { PlatformIcon } from "@/components/platform";
import { VideoThumb } from "@/components/video-thumb";
import * as I from "@/components/icons";

type AccCfg = { accountId: string; time: string; options: Options };
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function BulkView() {
  const user = useUser();
  const toast = useToast();
  const params = useSearchParams();
  const accounts = useAccounts();
  const vids = useApi<{ items: any[] }>("/api/videos?status=READY&limit=100");
  const templates = useApi<{ templates: { id: string; name: string; config: any }[] }>("/api/templates");
  const [videoIds, setVideoIds] = useState<string[]>(() => params.get("videos")?.split(",").filter(Boolean) ?? []);
  const [cfg, setCfg] = useState<AccCfg[]>([]);
  const [startDate, setStartDate] = useState(DateTime.now().setZone(user.timezone).plus({ days: 1 }).toISODate()!);
  const [everyNDays, setEveryNDays] = useState(1);
  const [skip, setSkip] = useState<number[]>([]);
  const [result, setResult] = useState<{ verdicts: Verdict[]; preview: any[]; blocked: boolean } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [tplName, setTplName] = useState("");
  const [tplOpen, setTplOpen] = useState(false);
  const active = accounts.filter((a) => a.status === "ACTIVE");
  const ready = vids.data?.items ?? [];
  const batch = user.approvalMode === "BATCH";

  const toggleVideo = (id: string) => (setResult(null), setVideoIds((v) => (v.includes(id) ? v.filter((x) => x !== id) : [...v, id])));
  const toggleAcc = (id: string, platform: any) => (setResult(null), setCfg((c) => (c.some((x) => x.accountId === id) ? c.filter((x) => x.accountId !== id) : [...c, { accountId: id, time: "18:00", options: defaultOptions(platform) }])));
  const setAcc = (id: string, p: Partial<AccCfg>) => (setResult(null), setCfg((c) => c.map((x) => (x.accountId === id ? { ...x, ...p } : x))));

  const body = (mode: "draft" | "submit" | "approve", dryRun: boolean) => ({
    videoIds, startDate, everyNDays, skipWeekdays: skip, mode, dryRun,
    accounts: cfg.map((c) => ({ accountId: c.accountId, time: c.time, options: cleanOptions(c.options) })),
  });
  const run = async (mode: "draft" | "submit" | "approve", dryRun: boolean) => {
    setBusy(dryRun ? "preview" : mode);
    try {
      const r = await api<any>("/api/posts/bulk", { body: body(mode, dryRun) });
      setResult(r);
      if (!dryRun) {
        if (r.blocked) toast.error("Some posts have problems. Nothing was created.");
        else {
          toast.success(`Created ${r.created} posts`);
          setResult(null);
          setVideoIds([]);
        }
      }
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const saveTemplate = async () => {
    try {
      await api("/api/templates", { body: { name: tplName, config: { accounts: cfg.map((c) => ({ ...c, options: cleanOptions(c.options) })), everyNDays, skipWeekdays: skip } } });
      toast.success("Template saved");
      setTplOpen(false);
      void templates.reload();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  const loadTemplate = (id: string) => {
    const t = templates.data?.templates.find((x) => x.id === id);
    if (!t) return;
    setCfg((t.config.accounts as AccCfg[]).filter((a) => active.some((x) => x.id === a.accountId)));
    setEveryNDays(t.config.everyNDays ?? 1);
    setSkip(t.config.skipWeekdays ?? []);
    setResult(null);
  };
  const deleteTemplate = async (id: string) => {
    await api(`/api/templates/${id}`, { method: "DELETE" }).catch(() => {});
    void templates.reload();
  };

  const missingText = ready.filter((v) => videoIds.includes(v.id) && !v.preferredCaption && !v.preferredTitle);
  const verdictBy = useMemo(() => new Map(result?.verdicts.map((v) => [v.key, v]) ?? []), [result]);
  const errorCount = result?.verdicts.filter((v) => v.errors.length).length ?? 0;
  const last = result?.preview.length ? DateTime.fromISO(result.preview[result.preview.length - 1].scheduledAt).setZone(user.timezone) : null;

  return (
    <div className="animate-fade-in">
      <PageHeader title="Bulk scheduler" description="Spread many videos across the coming weeks: one video per posting day, to every account you pick, using each video's saved text." />
      <div className="grid gap-6 xl:grid-cols-2">
        <Card title={`1. Videos (${videoIds.length} selected, in posting order)`} padded={false}>
          <ul className="max-h-[420px] divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
            {ready.length === 0 && <li className="px-5 py-6 text-sm muted">No processed videos. <Link href="/upload" className="link">Upload some</Link>.</li>}
            {[...ready].sort((a, b) => (videoIds.indexOf(a.id) + 1 || 1e9) - (videoIds.indexOf(b.id) + 1 || 1e9)).map((v) => {
              const pos = videoIds.indexOf(v.id);
              return (
                <li key={v.id} className={cx("flex items-center gap-3 px-5 py-2", pos >= 0 && "bg-brand-50/60 dark:bg-brand-500/5")}>
                  <Checkbox checked={pos >= 0} onChange={() => toggleVideo(v.id)} label={<span className="sr-only">Select {v.title}</span>} />
                  <span className="w-5 text-xs tabular-nums muted">{pos >= 0 ? pos + 1 : ""}</span>
                  <VideoThumb video={v} className="aspect-video w-20 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{v.title}</p>
                    <p className={cx("text-xs", v.preferredCaption || v.preferredTitle ? "muted" : "text-amber-600")}>{v.preferredCaption || v.preferredTitle ? "Has saved text" : "No saved caption yet"}</p>
                  </div>
                </li>
              );
            })}
          </ul>
        </Card>

        <div className="space-y-6">
          <Card title="2. Schedule" action={templates.data?.templates.length ? (
            <Select className="w-auto py-1 text-xs" value="" onChange={(e) => loadTemplate(e.target.value)} aria-label="Load template">
              <option value="" disabled>Load template…</option>
              {templates.data.templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </Select>
          ) : null}>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Start date" htmlFor="sd"><Input id="sd" type="date" value={startDate} onChange={(e) => (setStartDate(e.target.value), setResult(null))} /></Field>
              <Field label="Post every" htmlFor="every"><Select id="every" value={everyNDays} onChange={(e) => (setEveryNDays(Number(e.target.value)), setResult(null))}>{[1, 2, 3, 4, 5, 7].map((n) => <option key={n} value={n}>{n === 1 ? "day" : `${n} days`}</option>)}</Select></Field>
            </div>
            <p className="label mt-3">Skip these days</p>
            <div className="flex flex-wrap gap-1">
              {WEEKDAYS.map((d, i) => (
                <button key={d} type="button" onClick={() => (setResult(null), setSkip((s) => (s.includes(i + 1) ? s.filter((x) => x !== i + 1) : [...s, i + 1])))} aria-pressed={skip.includes(i + 1)} className={cx("rounded-md border px-2.5 py-1 text-xs", skip.includes(i + 1) ? "border-rose-300 bg-rose-50 text-rose-700 line-through dark:bg-rose-500/10" : "border-slate-200 dark:border-slate-700")}>{d}</button>
              ))}
            </div>
          </Card>

          <Card title="3. Accounts and times" action={cfg.length > 0 && <button className="link text-xs" onClick={() => (setTplName(""), setTplOpen(true))}>Save as template</button>}>
            {active.length === 0 ? <p className="text-sm muted">No active accounts. <Link href="/accounts" className="link">Connect one</Link>.</p> : (
              <div className="space-y-3">
                <div className="flex flex-wrap gap-2">
                  {active.map((a) => {
                    const on = cfg.some((c) => c.accountId === a.id);
                    return <button key={a.id} type="button" onClick={() => toggleAcc(a.id, a.platform)} aria-pressed={on} className={cx("inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm", on ? "border-brand-500 bg-brand-50 dark:bg-brand-500/10" : "border-slate-200 dark:border-slate-700")}><PlatformIcon platform={a.platform} />{a.displayName}</button>;
                  })}
                </div>
                {cfg.map((c) => {
                  const a = accounts.find((x) => x.id === c.accountId);
                  if (!a) return null;
                  return (
                    <details key={c.accountId} className="rounded-lg border border-slate-200 dark:border-slate-700" open>
                      <summary className="flex cursor-pointer items-center gap-2 px-3 py-2 text-sm font-medium"><PlatformIcon platform={a.platform} />{a.displayName}<span className="ml-auto font-normal muted">{c.time}</span></summary>
                      <div className="space-y-3 border-t border-slate-100 p-3 dark:border-slate-800">
                        <Field label={`Time (${user.timezone})`} htmlFor={`bt-${a.id}`}><Input id={`bt-${a.id}`} type="time" value={c.time} onChange={(e) => setAcc(a.id, { time: e.target.value })} className="w-36" /></Field>
                        <PlatformOptions platform={a.platform} accountId={a.id} value={c.options} onChange={(o) => setAcc(a.id, { options: o })} />
                      </div>
                    </details>
                  );
                })}
              </div>
            )}
          </Card>
        </div>
      </div>

      <Card className="mt-6" title="4. Review">
        {missingText.length > 0 && <div className="mb-4"><Alert tone="amber">{missingText.length} selected video{missingText.length > 1 ? "s have" : " has"} no saved caption. Open them in the <Link href="/ai" className="underline">AI generator</Link> or library first, or they'll post with only a title.</Alert></div>}
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => run("submit", true)} loading={busy === "preview"} disabled={!videoIds.length || !cfg.length}>Preview schedule</Button>
        </div>
        {result && (
          <div className="mt-4 space-y-4">
            <p className="text-sm">{result.preview.length} posts{last && <>, ending {last.toFormat("EEE d LLL yyyy")}</>}. {errorCount ? <span className="text-rose-600">{errorCount} with problems.</span> : <span className="text-emerald-600">No blocking problems.</span>}</p>
            <div className="max-h-80 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-700">
              <table className="w-full text-sm">
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {result.preview.map((p) => {
                    const v = verdictBy.get(p.key);
                    const a = accounts.find((x) => x.id === p.accountId);
                    return (
                      <tr key={p.key} className={v?.errors.length ? "bg-rose-50/60 dark:bg-rose-500/5" : undefined}>
                        <td className="whitespace-nowrap px-3 py-2 tabular-nums">{DateTime.fromISO(p.scheduledAt).setZone(user.timezone).toFormat("EEE d LLL, HH:mm")}</td>
                        <td className="px-3 py-2">{a && <span className="inline-flex items-center gap-1.5"><PlatformIcon platform={a.platform} />{a.displayName}</span>}</td>
                        <td className="max-w-xs truncate px-3 py-2">{p.title}</td>
                        <td className="px-3 py-2 text-xs">{v?.errors.length ? <span className="text-rose-600">{v.errors[0]}</span> : v?.warnings.length ? <span className="text-amber-600">{v.warnings[0]}</span> : <I.ICheck className="h-4 w-4 text-emerald-600" />}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {errorCount > 0 && <VerdictList verdicts={result.verdicts.filter((v) => v.errors.length)} accounts={accounts} />}
            <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-4 dark:border-slate-800">
              <Button variant="ghost" onClick={() => run("draft", false)} loading={busy === "draft"}>Save all as drafts</Button>
              <Button variant="secondary" onClick={() => run("submit", false)} loading={busy === "submit"} disabled={errorCount > 0}>Create, awaiting approval</Button>
              {batch ? (
                <Button onClick={() => run("approve", false)} loading={busy === "approve"} disabled={errorCount > 0}>Approve all &amp; schedule</Button>
              ) : (
                <span className="self-center text-xs muted">Turn on Batch approval in Settings to approve the whole schedule at once.</span>
              )}
            </div>
          </div>
        )}
      </Card>

      <Modal open={tplOpen} onClose={() => setTplOpen(false)} title="Save schedule template" footer={<><Button variant="secondary" onClick={() => setTplOpen(false)}>Cancel</Button><Button onClick={saveTemplate} disabled={!tplName.trim()}>Save</Button></>}>
        <Field label="Template name" htmlFor="tpl"><Input id="tpl" value={tplName} onChange={(e) => setTplName(e.target.value)} maxLength={80} placeholder="e.g. Weekday evenings" /></Field>
        {templates.data?.templates.length ? (
          <ul className="mt-4 space-y-1 text-sm">{templates.data.templates.map((t) => <li key={t.id} className="flex justify-between"><span>{t.name}</span><button className="text-rose-600" onClick={() => deleteTemplate(t.id)}>Delete</button></li>)}</ul>
        ) : null}
      </Modal>
    </div>
  );
}
