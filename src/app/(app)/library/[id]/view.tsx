"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { PLATFORM_SPECS, validateVideoForPlatform } from "@/lib/video/specs";
import { api } from "@/components/api";
import { useApi } from "@/components/hooks";
import { useToast } from "@/components/toast";
import { useUser } from "@/components/user-context";
import { AiPanel } from "@/components/ai-panel";
import { ShareOnX } from "@/components/share-x";
import { Composer, EditPostModal, useAccounts } from "@/components/post-editor";
import { PostActions } from "@/components/post-actions";
import { uploadVideo } from "@/components/uploader";
import { Alert, Badge, Button, Card, Input, Modal, Skeleton, Tabs } from "@/components/ui";
import { PlatformIcon, PLATFORM_ORDER, type PlatformKey } from "@/components/platform";
import { StatusBadge } from "@/components/status";
import { VideoStatusBadge } from "@/components/video-thumb";
import { fmtBytes, fmtDateTime, fmtDuration } from "@/components/format";
import * as I from "@/components/icons";

function SpecCheck({ video }: { video: any }) {
  if (video.status !== "READY" || !video.width) return null;
  const meta = { sizeBytes: Number(video.sizeBytes), durationSec: video.durationSec, width: video.width, height: video.height, fps: video.fps, ext: video.originalFilename.split(".").pop()?.toLowerCase() ?? "mp4" };
  return (
    <ul className="space-y-1.5 text-sm">
      {PLATFORM_ORDER.map((p) => {
        const r = validateVideoForPlatform(p, meta);
        return (
          <li key={p} className="flex items-start gap-2">
            <PlatformIcon platform={p} className="mt-0.5" />
            <span className="w-20 shrink-0">{PLATFORM_SPECS[p].label}</span>
            {r.errors.length ? <span className="text-rose-600">{r.errors[0]}</span> : r.warnings.length ? <span className="text-amber-600">{r.warnings[0]}</span> : <span className="text-emerald-600">Compatible</span>}
          </li>
        );
      })}
    </ul>
  );
}

export function VideoDetail({ id }: { id: string }) {
  const user = useUser();
  const toast = useToast();
  const router = useRouter();
  const { data, error, reload } = useApi<{ video: any; suggestion: any; posts: any[] }>(`/api/videos/${id}`, { pollMs: 10_000 });
  const accounts = useAccounts();
  const [tab, setTab] = useState<"schedule" | "ai">("schedule");
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState("");
  const [editPost, setEditPost] = useState<any>(null);
  const [del, setDel] = useState(false);
  const [replace, setReplace] = useState<{ pct: number; ctrl: AbortController } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  if (error) return <Alert tone="red">{error}</Alert>;
  if (!data) return <div className="space-y-4"><Skeleton className="h-8 w-64" /><Skeleton className="aspect-video max-w-2xl" /></div>;
  const { video, posts, suggestion } = data;
  const replacing = Boolean(video.pendingStorageKey);
  const failedReason = video.status === "FAILED" && !replacing ? video.statusReason : null;

  const rename = async () => {
    try {
      await api(`/api/videos/${id}`, { method: "PATCH", body: { title: name } });
      setRenaming(false);
      void reload();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  const remove = async () => {
    try {
      await api(`/api/videos/${id}`, { method: "DELETE" });
      toast.success("Video deleted");
      router.replace("/library");
    } catch (e) {
      toast.error((e as Error).message);
      setDel(false);
    }
  };
  const doReplace = async (file: File) => {
    const ctrl = new AbortController();
    setReplace({ pct: 0, ctrl });
    try {
      await uploadVideo(file, { replaceVideoId: id, signal: ctrl.signal, onProgress: (p) => setReplace((r) => r && { ...r, pct: Math.round((p.loaded / p.total) * 100) }) });
      toast.success("Replacement uploaded. Scheduled posts for this video need approval again.");
    } catch (e) {
      if ((e as Error).name !== "AbortError") toast.error((e as Error).message);
    } finally {
      setReplace(null);
      void reload();
    }
  };

  const activePosts = posts.filter((p) => p.status !== "CANCELLED");

  return (
    <div className="animate-fade-in">
      <div className="mb-4 text-sm"><Link href="/library" className="link">← Library</Link></div>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          {renaming ? (
            <div className="flex gap-2"><Input value={name} onChange={(e) => setName(e.target.value)} maxLength={200} autoFocus onKeyDown={(e) => e.key === "Enter" && rename()} aria-label="Video name" /><Button onClick={rename}>Save</Button><Button variant="ghost" onClick={() => setRenaming(false)}>Cancel</Button></div>
          ) : (
            <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
              <span className="truncate">{video.title}</span>
              <button onClick={() => (setName(video.title), setRenaming(true))} className="rounded p-1 text-slate-400 hover:text-slate-700" aria-label="Rename"><I.IEdit className="h-4 w-4" /></button>
            </h1>
          )}
          <p className="mt-1 text-sm muted">{video.originalFilename} · {fmtBytes(Number(video.sizeBytes))}{video.durationSec != null && ` · ${fmtDuration(video.durationSec)}`}{video.width && ` · ${video.width}×${video.height}`}</p>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={() => fileRef.current?.click()} disabled={Boolean(replace) || video.status === "UPLOADING"}><I.IRefresh className="h-4 w-4" />Replace file</Button>
          <input ref={fileRef} type="file" accept="video/mp4,video/quicktime,video/x-m4v,video/webm" className="hidden" onChange={(e) => (e.target.files?.[0] && doReplace(e.target.files[0]), (e.target.value = ""))} />
          <Button variant="danger" onClick={() => setDel(true)}><I.ITrash className="h-4 w-4" />Delete</Button>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <div className="space-y-4">
          <div className="card overflow-hidden">
            {video.status === "READY" ? (
              <video key={video.storageKey} controls preload="metadata" poster={video.thumbnailKey ? `/api/videos/${id}/thumbnail` : undefined} className="max-h-[70vh] w-full bg-black" src={`/api/videos/${id}/stream`} />
            ) : (
              <div className="flex aspect-video items-center justify-center bg-slate-100 dark:bg-slate-800"><VideoStatusBadge status={video.status} /></div>
            )}
          </div>
          {replace && <Alert tone="blue" title={`Uploading replacement… ${replace.pct}%`}><button className="underline" onClick={() => replace.ctrl.abort()}>Cancel</button></Alert>}
          {replacing && !replace && <Alert tone="blue">A replacement file is being processed.</Alert>}
          {failedReason && <Alert tone="red" title="Processing failed">{failedReason}</Alert>}
          {video.status === "PROCESSING" && <Alert tone="blue">Checking the video and creating a thumbnail…</Alert>}
          <Card title="Platform compatibility"><SpecCheck video={video} />{video.status !== "READY" && <p className="text-sm muted">Available after processing.</p>}</Card>
          {video.status === "READY" && (
            <ShareOnX videoId={id} defaultText={[video.preferredCaption || video.preferredTitle || video.title || "", (video.preferredHashtags ?? []).join(" ")].filter(Boolean).join("\n\n")} />
          )}
        </div>

        <div className="space-y-4">
          <Tabs value={tab} onChange={setTab} items={[{ value: "schedule", label: "Schedule" }, { value: "ai", label: <span className="inline-flex items-center gap-1.5"><I.ISparkles className="h-4 w-4" />AI text</span> }]} />
          {tab === "ai" ? (
            <AiPanel video={video} onSaved={() => reload()} />
          ) : (
            <>
              {activePosts.length > 0 && (
                <Card title="Posts for this video" padded={false}>
                  <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                    {activePosts.map((p) => (
                      <li key={p.id} className="px-5 py-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <PlatformIcon platform={p.platform as PlatformKey} className="h-5 w-5" />
                          <span className="text-sm font-medium">{p.socialAccount.displayName}</span>
                          <StatusBadge status={p.status} />
                          {p.aiGenerated && <Badge tone="violet">AI-assisted</Badge>}
                          <span className="ml-auto text-sm muted">{fmtDateTime(p.publishedAt ?? p.scheduledAt, user.timezone)}</span>
                        </div>
                        {p.lastError && p.status !== "PUBLISHED" && <p className="mt-1 text-xs text-rose-600">{p.lastError}</p>}
                        <div className="mt-2"><PostActions post={{ ...p, video }} onChanged={reload} onEdit={setEditPost} /></div>
                      </li>
                    ))}
                  </ul>
                </Card>
              )}
              <Card title="New post">
                {video.status !== "READY" ? (
                  <p className="text-sm muted">You can schedule this video once processing has finished.</p>
                ) : (
                  <>
                    {!video.preferredCaption && !video.preferredTitle && (
                      <div className="mb-4"><Alert tone="blue">Tip: open <button className="underline" onClick={() => setTab("ai")}>AI text</button> to generate and save a title and caption first. They'll pre-fill here.</Alert></div>
                    )}
                    <Composer video={video} accounts={accounts} suggestion={suggestion} onDone={reload} />
                  </>
                )}
              </Card>
            </>
          )}
        </div>
      </div>

      <EditPostModal post={editPost && { ...editPost, video }} onClose={() => setEditPost(null)} onSaved={reload} />
      <Modal open={del} onClose={() => setDel(false)} title="Delete this video?" footer={<><Button variant="secondary" onClick={() => setDel(false)}>Cancel</Button><Button variant="danger" onClick={remove}>Delete</Button></>}>
        <p className="text-sm muted">The file is removed from storage and upcoming posts are cancelled. Publishing history is kept. Copies already published on social platforms are not affected.</p>
      </Modal>
    </div>
  );
}
