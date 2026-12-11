"use client";
import Link from "next/link";
import { useMemo, useState, type DragEvent } from "react";
import { DateTime } from "luxon";
import { api } from "@/components/api";
import { useApi } from "@/components/hooks";
import { useToast } from "@/components/toast";
import { useUser } from "@/components/user-context";
import { EditPostModal } from "@/components/post-editor";
import { PostActions } from "@/components/post-actions";
import { Button, Modal, PageHeader, Select, Tabs, cx } from "@/components/ui";
import { PlatformIcon, PLATFORM_META, PLATFORM_ORDER, type PlatformKey } from "@/components/platform";
import { StatusBadge, STATUS_LIST, statusLabel, type PostStatus } from "@/components/status";
import * as I from "@/components/icons";

type View = "month" | "week" | "day";
const DOT: Record<string, string> = { SCHEDULED: "border-l-brand-500", AWAITING_APPROVAL: "border-l-amber-500", DRAFT: "border-l-slate-400", PUBLISHED: "border-l-emerald-500", FAILED: "border-l-rose-500", PAUSED: "border-l-violet-500", PROCESSING: "border-l-sky-500", PUBLISHING: "border-l-sky-500", CANCELLED: "border-l-slate-300" };
const MOVABLE = ["DRAFT", "AWAITING_APPROVAL", "SCHEDULED", "PAUSED"];

export function CalendarView() {
  const user = useUser();
  const tz = user.timezone;
  const toast = useToast();
  const [view, setView] = useState<View>("month");
  const [cursor, setCursor] = useState(() => DateTime.now().setZone(tz).startOf("day"));
  const [platform, setPlatform] = useState("");
  const [status, setStatus] = useState("");
  const [open, setOpen] = useState<any>(null);
  const [edit, setEdit] = useState<any>(null);
  const [dragOver, setDragOver] = useState<string | null>(null);

  const range = useMemo(() => {
    if (view === "day") return { start: cursor.startOf("day"), end: cursor.endOf("day") };
    if (view === "week") return { start: cursor.startOf("week"), end: cursor.endOf("week") };
    const s = cursor.startOf("month").startOf("week");
    return { start: s, end: s.plus({ weeks: 6 }).minus({ milliseconds: 1 }) };
  }, [view, cursor]);

  const qs = new URLSearchParams({ from: range.start.toUTC().toISO()!, to: range.end.toUTC().toISO()!, limit: "500" });
  if (platform) qs.set("platform", platform);
  qs.set("status", status || STATUS_LIST.filter((s) => s !== "CANCELLED").join(","));
  const { data, reload } = useApi<{ items: any[] }>(`/api/posts?${qs}`, { pollMs: 30_000 });

  const byDay = useMemo(() => {
    const m = new Map<string, any[]>();
    for (const p of data?.items ?? []) {
      const k = DateTime.fromISO(p.scheduledAt).setZone(tz).toISODate()!;
      m.set(k, [...(m.get(k) ?? []), p]);
    }
    return m;
  }, [data, tz]);

  // Conflicts: two live posts on the same account less than an hour apart.
  const conflicts = useMemo(() => {
    const ids = new Set<string>();
    const live = (data?.items ?? []).filter((p) => !["CANCELLED", "FAILED", "DRAFT"].includes(p.status));
    const byAcc = new Map<string, any[]>();
    for (const p of live) byAcc.set(p.socialAccountId, [...(byAcc.get(p.socialAccountId) ?? []), p]);
    for (const list of byAcc.values()) {
      list.sort((a, b) => +new Date(a.scheduledAt) - +new Date(b.scheduledAt));
      for (let i = 1; i < list.length; i++)
        if (+new Date(list[i].scheduledAt) - +new Date(list[i - 1].scheduledAt) < 3600_000) {
          ids.add(list[i].id);
          ids.add(list[i - 1].id);
        }
    }
    return ids;
  }, [data]);

  const move = (step: number) => setCursor((c) => c.plus(view === "month" ? { months: step } : view === "week" ? { weeks: step } : { days: step }));

  const onDrop = async (e: DragEvent, day: DateTime, hour?: number) => {
    e.preventDefault();
    setDragOver(null);
    const id = e.dataTransfer.getData("text/post-id");
    const post = data?.items.find((p) => p.id === id);
    if (!post) return;
    const local = DateTime.fromISO(post.scheduledAt).setZone(tz);
    const time = hour === undefined ? local.toFormat("HH:mm") : `${String(hour).padStart(2, "0")}:${local.toFormat("mm")}`;
    const date = day.toISODate()!;
    if (date === local.toISODate() && time === local.toFormat("HH:mm")) return;
    try {
      const r = await api<any>(`/api/posts/${id}`, { method: "PATCH", body: { date, time } });
      if (r.blocked) toast.error(r.verdict.errors[0] ?? "Can't move this post there");
      else {
        toast.success(`Moved to ${day.toFormat("d LLL")} ${time}`);
        if (r.verdict.warnings.length) toast.info(r.verdict.warnings[0]);
      }
    } catch (err) {
      toast.error((err as Error).message);
    }
    void reload();
  };

  const Chip = ({ p }: { p: any }) => {
    const movable = MOVABLE.includes(p.status);
    return (
      <button
        draggable={movable}
        onDragStart={(e) => e.dataTransfer.setData("text/post-id", p.id)}
        onClick={() => setOpen(p)}
        className={cx("flex w-full items-center gap-1.5 truncate rounded border-l-[3px] bg-slate-50 px-1.5 py-0.5 text-left text-[11px] hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700", DOT[p.status], movable && "cursor-grab", conflicts.has(p.id) && "ring-1 ring-amber-500")}
        title={`${PLATFORM_META[p.platform as PlatformKey].label} · ${statusLabel(p.status)}${conflicts.has(p.id) ? " · less than 1h from another post on this account" : ""}`}
      >
        <PlatformIcon platform={p.platform} className="h-3 w-3" />
        <span className="tabular-nums muted">{DateTime.fromISO(p.scheduledAt).setZone(tz).toFormat("HH:mm")}</span>
        <span className="truncate">{p.title || p.caption || p.video?.title}</span>
        {conflicts.has(p.id) && <I.IWarn className="ml-auto h-3 w-3 shrink-0 text-amber-500" />}
      </button>
    );
  };

  const today = DateTime.now().setZone(tz).toISODate();
  const title = view === "month" ? cursor.toFormat("LLLL yyyy") : view === "week" ? `${range.start.toFormat("d LLL")} – ${range.end.toFormat("d LLL yyyy")}` : cursor.toFormat("EEEE d LLLL yyyy");

  return (
    <div className="animate-fade-in">
      <PageHeader title="Publishing calendar" description={`Drag a post to reschedule it. Times in ${tz}.`} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1">
          <Button size="sm" variant="secondary" onClick={() => move(-1)} aria-label="Previous"><I.IChevronLeft className="h-4 w-4" /></Button>
          <Button size="sm" variant="secondary" onClick={() => setCursor(DateTime.now().setZone(tz).startOf("day"))}>Today</Button>
          <Button size="sm" variant="secondary" onClick={() => move(1)} aria-label="Next"><I.IChevronRight className="h-4 w-4" /></Button>
        </div>
        <h2 className="min-w-[10rem] text-lg font-semibold">{title}</h2>
        <div className="flex-1" />
        <Select value={platform} onChange={(e) => setPlatform(e.target.value)} className="w-auto py-1.5" aria-label="Platform filter">
          <option value="">All platforms</option>
          {PLATFORM_ORDER.map((p) => <option key={p} value={p}>{PLATFORM_META[p].label}</option>)}
        </Select>
        <Select value={status} onChange={(e) => setStatus(e.target.value)} className="w-auto py-1.5" aria-label="Status filter">
          <option value="">All statuses</option>
          {STATUS_LIST.map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}
        </Select>
        <Tabs value={view} onChange={setView} items={[{ value: "month", label: "Month" }, { value: "week", label: "Week" }, { value: "day", label: "Day" }]} />
      </div>
      {conflicts.size > 0 && <p className="mb-3 flex items-center gap-1.5 text-sm text-amber-700 dark:text-amber-300"><I.IWarn className="h-4 w-4" />{conflicts.size} posts are within an hour of another post on the same account.</p>}

      {view === "month" && (
        <div className="card overflow-hidden">
          <div className="grid grid-cols-7 border-b border-slate-200 text-center text-xs font-medium muted dark:border-slate-800">
            {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => <div key={d} className="py-2">{d}</div>)}
          </div>
          <div className="grid grid-cols-7">
            {Array.from({ length: 42 }, (_, i) => {
              const day = range.start.plus({ days: i });
              const key = day.toISODate()!;
              const posts = byDay.get(key) ?? [];
              const inMonth = day.month === cursor.month;
              return (
                <div
                  key={key}
                  onDragOver={(e) => (e.preventDefault(), setDragOver(key))}
                  onDragLeave={() => setDragOver(null)}
                  onDrop={(e) => onDrop(e, day)}
                  className={cx("min-h-[5.5rem] border-b border-r border-slate-100 p-1 dark:border-slate-800 sm:min-h-[7rem]", !inMonth && "bg-slate-50/60 dark:bg-slate-900/40", dragOver === key && "bg-brand-50 dark:bg-brand-500/10")}
                >
                  <button onClick={() => (setCursor(day), setView("day"))} className={cx("mb-1 flex h-6 w-6 items-center justify-center rounded-full text-xs", key === today ? "bg-brand-600 font-semibold text-white" : inMonth ? "" : "muted")}>{day.day}</button>
                  <div className="hidden space-y-0.5 sm:block">
                    {posts.slice(0, 3).map((p) => <Chip key={p.id} p={p} />)}
                    {posts.length > 3 && <button onClick={() => (setCursor(day), setView("day"))} className="px-1 text-[11px] link">+{posts.length - 3} more</button>}
                  </div>
                  <div className="flex flex-wrap gap-0.5 sm:hidden">
                    {posts.slice(0, 6).map((p) => <PlatformIcon key={p.id} platform={p.platform} className="h-3 w-3" />)}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {(view === "week" || view === "day") && (
        <div className="card overflow-x-auto">
          <div className={cx("grid min-w-[640px]", view === "week" ? "grid-cols-[56px_repeat(7,1fr)]" : "grid-cols-[56px_1fr]")}>
            <div />
            {Array.from({ length: view === "week" ? 7 : 1 }, (_, d) => {
              const day = range.start.plus({ days: d });
              return <div key={d} className={cx("border-b border-slate-200 py-2 text-center text-sm dark:border-slate-800", day.toISODate() === today && "font-semibold text-brand-600")}>{day.toFormat("EEE d")}</div>;
            })}
            {Array.from({ length: 24 }, (_, h) => (
              <div key={h} className="contents">
                <div className="border-r border-slate-100 pr-2 pt-1 text-right text-[11px] muted dark:border-slate-800">{String(h).padStart(2, "0")}:00</div>
                {Array.from({ length: view === "week" ? 7 : 1 }, (_, d) => {
                  const day = range.start.plus({ days: d });
                  const key = `${day.toISODate()}-${h}`;
                  const posts = (byDay.get(day.toISODate()!) ?? []).filter((p) => DateTime.fromISO(p.scheduledAt).setZone(tz).hour === h);
                  return (
                    <div key={key} onDragOver={(e) => (e.preventDefault(), setDragOver(key))} onDragLeave={() => setDragOver(null)} onDrop={(e) => onDrop(e, day, h)} className={cx("min-h-[2.5rem] space-y-0.5 border-b border-r border-slate-100 p-0.5 dark:border-slate-800", dragOver === key && "bg-brand-50 dark:bg-brand-500/10")}>
                      {posts.map((p) => <Chip key={p.id} p={p} />)}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      )}

      {view === "month" && (
        <div className="mt-4 sm:hidden">
          <p className="mb-2 text-sm font-medium">Tap a day to see its posts.</p>
        </div>
      )}

      <Modal open={Boolean(open)} onClose={() => setOpen(null)} title={open ? <span className="flex items-center gap-2"><PlatformIcon platform={open.platform} />{open.socialAccount.displayName}</span> : ""}>
        {open && (
          <div className="space-y-3 text-sm">
            <div className="flex flex-wrap items-center gap-2"><StatusBadge status={open.status as PostStatus} /><span className="muted">{DateTime.fromISO(open.scheduledAt).setZone(tz).toFormat("EEE d LLL yyyy, HH:mm")}</span></div>
            {open.title && <p className="font-medium">{open.title}</p>}
            {(open.caption || open.description) && <p className="whitespace-pre-wrap muted">{open.platform === "YOUTUBE" ? open.description : open.caption}</p>}
            {open.hashtags?.length > 0 && <p className="text-brand-600">{open.hashtags.join(" ")}</p>}
            {open.lastError && <p className="text-rose-600">{open.lastError}</p>}
            <p><Link href={`/library/${open.videoId}`} className="link">Open video</Link></p>
            <PostActions post={open} onChanged={() => (setOpen(null), reload())} onEdit={(p) => (setOpen(null), setEdit(p))} />
          </div>
        )}
      </Modal>
      <EditPostModal post={edit} onClose={() => setEdit(null)} onSaved={reload} />
    </div>
  );
}
