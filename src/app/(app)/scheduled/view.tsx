"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { api } from "@/components/api";
import { useApi } from "@/components/hooks";
import { useToast } from "@/components/toast";
import { useUser } from "@/components/user-context";
import { EditPostModal, VerdictList, useAccounts } from "@/components/post-editor";
import { PostList } from "@/components/post-list";
import { Alert, Button, Card, EmptyState, Input, PageHeader, Select, Skeleton } from "@/components/ui";
import { PLATFORM_META, PLATFORM_ORDER } from "@/components/platform";
import * as I from "@/components/icons";

const GROUPS = { all: "DRAFT,AWAITING_APPROVAL,SCHEDULED,PAUSED", AWAITING_APPROVAL: "AWAITING_APPROVAL", SCHEDULED: "SCHEDULED", DRAFT: "DRAFT", PAUSED: "PAUSED" } as const;

export function ScheduledView() {
  const user = useUser();
  const toast = useToast();
  const accounts = useAccounts();
  const params = useSearchParams();
  const [group, setGroup] = useState<keyof typeof GROUPS>((params.get("status") as keyof typeof GROUPS) in GROUPS ? (params.get("status") as keyof typeof GROUPS) : "all");
  const [platform, setPlatform] = useState("");
  const [q, setQ] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [edit, setEdit] = useState<any>(null);
  const [verdicts, setVerdicts] = useState<any[] | null>(null);
  const [busy, setBusy] = useState(false);
  const qs = new URLSearchParams({ status: GROUPS[group], limit: "200" });
  if (platform) qs.set("platform", platform);
  if (q.trim()) qs.set("q", q.trim());
  const { data, reload } = useApi<{ items: any[]; total: number }>(`/api/posts?${qs}`, { pollMs: 20_000 });
  const batch = user.approvalMode === "BATCH";
  const approvable = (p: any) => ["DRAFT", "AWAITING_APPROVAL"].includes(p.status);

  const approveSelected = async () => {
    setBusy(true);
    try {
      const r = await api<any>("/api/posts/approve", { body: { ids: [...selected] } });
      if (r.blocked) {
        setVerdicts(r.verdicts);
        toast.error("Some posts have problems. Nothing was approved.");
      } else {
        toast.success(`Approved ${r.approved} posts`);
        setSelected(new Set());
        setVerdicts(null);
      }
      void reload();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="animate-fade-in">
      <PageHeader title="Scheduled posts" description="Everything that hasn't been published yet." actions={<Link href="/calendar"><Button variant="secondary"><I.ICalendar className="h-4 w-4" />Calendar</Button></Link>} />
      <div className="mb-4 flex flex-wrap gap-2">
        <Select value={group} onChange={(e) => (setGroup(e.target.value as keyof typeof GROUPS), setSelected(new Set()))} className="w-auto" aria-label="Status">
          <option value="all">All upcoming</option><option value="AWAITING_APPROVAL">Awaiting approval</option><option value="SCHEDULED">Scheduled</option><option value="DRAFT">Drafts</option><option value="PAUSED">Paused</option>
        </Select>
        <Select value={platform} onChange={(e) => setPlatform(e.target.value)} className="w-auto" aria-label="Platform">
          <option value="">All platforms</option>
          {PLATFORM_ORDER.map((p) => <option key={p} value={p}>{PLATFORM_META[p].label}</option>)}
        </Select>
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search text" className="w-48" aria-label="Search" />
      </div>
      {batch ? (
        selected.size > 0 && (
          <div className="mb-4 flex items-center gap-3 rounded-lg border border-brand-200 bg-brand-50 px-4 py-2 dark:border-brand-500/30 dark:bg-brand-950">
            <span className="text-sm font-medium">{selected.size} selected</span>
            <div className="flex-1" />
            <Button size="sm" onClick={approveSelected} loading={busy}><I.ICheck className="h-4 w-4" />Approve selected</Button>
            <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>Clear</Button>
          </div>
        )
      ) : (
        data?.items.some(approvable) && <div className="mb-4"><Alert tone="blue">Manual approval mode: approve each post after reviewing it. Switch to Batch mode in <Link href="/settings" className="underline">Settings</Link> to approve many at once.</Alert></div>
      )}
      {verdicts && <div className="mb-4"><VerdictList verdicts={verdicts} accounts={accounts} /></div>}
      <Card padded={false}>
        {!data ? <div className="space-y-3 p-5">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-16" />)}</div> : data.items.length === 0 ? (
          <EmptyState icon={<I.IClock />} title="No posts here" description="Schedule a video from the library or the bulk scheduler." action={<Link href="/library"><Button size="sm">Open library</Button></Link>} />
        ) : (
          <PostList
            posts={data.items}
            onChanged={reload}
            onEdit={setEdit}
            selectable={batch ? approvable : undefined}
            selected={selected}
            onToggle={(id) => setSelected((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; })}
          />
        )}
      </Card>
      <EditPostModal post={edit} onClose={() => setEdit(null)} onSaved={reload} />
    </div>
  );
}
