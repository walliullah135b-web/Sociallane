"use client";
import { useState } from "react";
import { api } from "./api";
import { useToast } from "./toast";
import { Button, Modal, Spinner, Checkbox, Alert } from "./ui";
import { useApi } from "./hooks";
import { useUser } from "./user-context";
import { fmtDateTime } from "./format";
import * as I from "./icons";

type Action = "approve" | "pause" | "resume" | "retry" | "cancel";

export function PostActions({ post, onChanged, onEdit, compact }: { post: any; onChanged: () => void; onEdit?: (p: any) => void; compact?: boolean }) {
  const toast = useToast();
  const [busy, setBusy] = useState<Action | null>(null);
  const [logs, setLogs] = useState(false);
  const [retryConfirm, setRetryConfirm] = useState(false);
  const [confirmed, setConfirmed] = useState(false);

  const run = async (action: Action, extra: Record<string, unknown> = {}) => {
    if (action === "cancel" && !confirm("Cancel this post? It won't be published.")) return;
    setBusy(action);
    try {
      const r = await api<any>(`/api/posts/${post.id}/action`, { body: { action, ...extra } });
      if (r?.blocked) {
        const msgs = r.verdicts?.flatMap((v: any) => v.errors) ?? [];
        toast.error(msgs[0] ?? "This post can't be approved yet");
      } else toast.success({ approve: "Approved and scheduled", pause: "Paused", resume: "Resumed", retry: "Queued for retry", cancel: "Cancelled" }[action]);
      onChanged();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
      setRetryConfirm(false);
      setConfirmed(false);
    }
  };
  const s = post.status as string;
  const size = "sm" as const;
  const unknownOutcome = s === "FAILED" && post.errorKind === "UNKNOWN_OUTCOME";
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {["DRAFT", "AWAITING_APPROVAL"].includes(s) && <Button size={size} onClick={() => run("approve")} loading={busy === "approve"}><I.ICheck className="h-3.5 w-3.5" />Approve</Button>}
      {onEdit && ["DRAFT", "AWAITING_APPROVAL", "SCHEDULED", "PAUSED", "FAILED"].includes(s) && <Button size={size} variant="secondary" onClick={() => onEdit(post)}><I.IEdit className="h-3.5 w-3.5" />{compact ? "" : "Edit"}</Button>}
      {["SCHEDULED", "AWAITING_APPROVAL"].includes(s) && <Button size={size} variant="secondary" onClick={() => run("pause")} loading={busy === "pause"}><I.IPause className="h-3.5 w-3.5" />{compact ? "" : "Pause"}</Button>}
      {s === "PAUSED" && <Button size={size} variant="secondary" onClick={() => run("resume")} loading={busy === "resume"}><I.IPlay className="h-3.5 w-3.5" />Resume</Button>}
      {s === "FAILED" && <Button size={size} variant="secondary" onClick={() => (unknownOutcome ? setRetryConfirm(true) : run("retry"))} loading={busy === "retry"}><I.IRefresh className="h-3.5 w-3.5" />Retry</Button>}
      {["DRAFT", "AWAITING_APPROVAL", "SCHEDULED", "PAUSED", "FAILED"].includes(s) && <Button size={size} variant="ghost" onClick={() => run("cancel")} loading={busy === "cancel"}>Cancel</Button>}
      {post.remoteUrl && <a href={post.remoteUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium text-brand-600 hover:bg-brand-50 dark:text-brand-400 dark:hover:bg-brand-500/10">View<I.IExternal className="h-3.5 w-3.5" /></a>}
      <Button size={size} variant="ghost" onClick={() => setLogs(true)}>Log</Button>
      <LogsModal postId={logs ? post.id : null} onClose={() => setLogs(false)} />
      <Modal open={retryConfirm} onClose={() => setRetryConfirm(false)} title="Check before retrying" footer={<><Button variant="secondary" onClick={() => setRetryConfirm(false)}>Back</Button><Button disabled={!confirmed} loading={busy === "retry"} onClick={() => run("retry", { confirmNotPublished: true })}>Retry publishing</Button></>}>
        <Alert tone="amber" title="We couldn't confirm whether this post went out">The connection dropped after the platform received the request. Retrying might create a duplicate.</Alert>
        <p className="mt-3 text-sm">Open the account on {post.socialAccount?.displayName ?? "the platform"} and check whether the video is already there.</p>
        <Checkbox className="mt-4" checked={confirmed} onChange={setConfirmed} label="I checked: it was not published" />
      </Modal>
    </div>
  );
}

const EVENT_TONE: Record<string, string> = { published: "text-emerald-600", error_permanent: "text-rose-600", error_auth: "text-rose-600", preflight_failed: "text-rose-600", error_unknown_outcome: "text-amber-600", error_transient: "text-amber-600", error_rate_limit: "text-amber-600" };

export function LogsModal({ postId, onClose }: { postId: string | null; onClose: () => void }) {
  const user = useUser();
  const { data, loading } = useApi<{ logs: any[] }>(postId ? `/api/posts/${postId}/logs` : null);
  return (
    <Modal open={Boolean(postId)} onClose={onClose} title="Publishing log" wide>
      {loading ? <Spinner /> : !data?.logs.length ? <p className="text-sm muted">No activity yet.</p> : (
        <ol className="space-y-3">
          {data.logs.map((l) => (
            <li key={l.id} className="flex gap-3 text-sm">
              <span className="w-36 shrink-0 tabular-nums muted">{fmtDateTime(l.createdAt, user.timezone, "d LLL HH:mm:ss")}</span>
              <div className="min-w-0">
                <p className={`font-medium ${EVENT_TONE[l.event] ?? ""}`}>{l.event.replace(/_/g, " ")}{l.attempt ? ` · attempt ${l.attempt}` : ""}</p>
                {l.message && <p className="break-words muted">{l.message}</p>}
              </div>
            </li>
          ))}
        </ol>
      )}
    </Modal>
  );
}
