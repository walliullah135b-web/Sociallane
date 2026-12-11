"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { api } from "@/components/api";
import { useApi } from "@/components/hooks";
import { useToast } from "@/components/toast";
import { Button, Checkbox, EmptyState, Field, Input, Modal, PageHeader, Select, Skeleton, cx } from "@/components/ui";
import { PlatformIcon, PLATFORM_META, PLATFORM_ORDER } from "@/components/platform";
import { VideoStatusBadge, VideoThumb } from "@/components/video-thumb";
import { fmtBytes, fmtRelative } from "@/components/format";
import * as I from "@/components/icons";

type Folder = { id: string; name: string; _count: { videos: number } };

export function LibraryView() {
  const router = useRouter();
  const toast = useToast();
  const [q, setQ] = useState("");
  const [debounced, setDebounced] = useState("");
  const [folderId, setFolderId] = useState("");
  const [status, setStatus] = useState("");
  const [platform, setPlatform] = useState("");
  const [sort, setSort] = useState("new");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [folderModal, setFolderModal] = useState<null | { mode: "create" } | { mode: "rename"; folder: Folder }>(null);
  const [folderName, setFolderName] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => (setDebounced(q), setPage(1)), 300);
    return () => clearTimeout(t);
  }, [q]);

  const qs = useMemo(() => {
    const p = new URLSearchParams({ sort, page: String(page), limit: "24" });
    if (debounced) p.set("q", debounced);
    if (folderId) p.set("folderId", folderId);
    if (status) p.set("status", status);
    if (platform) p.set("platform", platform);
    return p.toString();
  }, [debounced, folderId, status, platform, sort, page]);

  const { data, loading, reload } = useApi<{ items: any[]; total: number }>(`/api/videos?${qs}`, { pollMs: 15_000 });
  const folders = useApi<{ folders: Folder[] }>("/api/folders");
  const items = data?.items ?? [];
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / 24));

  const toggle = (id: string) => setSelected((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const allOnPage = items.length > 0 && items.every((v) => selected.has(v.id));

  const saveFolder = async () => {
    try {
      if (folderModal?.mode === "rename") await api(`/api/folders/${folderModal.folder.id}`, { method: "PATCH", body: { name: folderName } });
      else await api("/api/folders", { body: { name: folderName } });
      setFolderModal(null);
      void folders.reload();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  const deleteFolder = async (f: Folder) => {
    if (!confirm(`Delete the folder "${f.name}"? Videos in it are kept.`)) return;
    await api(`/api/folders/${f.id}`, { method: "DELETE" }).catch((e) => toast.error(e.message));
    if (folderId === f.id) setFolderId("");
    void folders.reload();
  };
  const moveSelected = async (target: string) => {
    setBusy(true);
    let ok = 0;
    for (const id of selected) await api(`/api/videos/${id}`, { method: "PATCH", body: { folderId: target || null } }).then(() => ok++).catch(() => {});
    setBusy(false);
    toast.success(`Moved ${ok} video${ok === 1 ? "" : "s"}`);
    setSelected(new Set());
    void reload();
    void folders.reload();
  };
  const deleteSelected = async () => {
    setBusy(true);
    let ok = 0;
    const errors: string[] = [];
    for (const id of selected) await api(`/api/videos/${id}`, { method: "DELETE" }).then(() => ok++).catch((e) => errors.push(e.message));
    setBusy(false);
    setConfirmDelete(false);
    ok && toast.success(`Deleted ${ok} video${ok === 1 ? "" : "s"}`);
    errors.length && toast.error(errors[0]);
    setSelected(new Set());
    void reload();
  };

  return (
    <div className="animate-fade-in">
      <PageHeader title="Content library" description={data ? `${data.total} video${data.total === 1 ? "" : "s"}` : undefined} actions={<Link href="/upload"><Button><I.IUpload className="h-4 w-4" />Upload</Button></Link>} />

      <div className="grid gap-6 lg:grid-cols-[220px_1fr]">
        <aside className="space-y-1">
          <div className="mb-2 flex items-center justify-between px-1">
            <span className="text-xs font-semibold uppercase tracking-wide muted">Folders</span>
            <button className="link text-xs" onClick={() => (setFolderName(""), setFolderModal({ mode: "create" }))}>+ New</button>
          </div>
          <div className="flex gap-1 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible">
            {[{ id: "", name: "All videos" }, { id: "none", name: "Unfiled" }].map((f) => (
              <button key={f.id} onClick={() => (setFolderId(f.id), setPage(1))} className={cx("whitespace-nowrap rounded-lg px-3 py-1.5 text-left text-sm", folderId === f.id ? "bg-brand-50 font-medium text-brand-700 dark:bg-brand-500/10 dark:text-brand-300" : "hover:bg-slate-100 dark:hover:bg-slate-800")}>{f.name}</button>
            ))}
            {folders.data?.folders.map((f) => (
              <div key={f.id} className={cx("group flex items-center rounded-lg", folderId === f.id ? "bg-brand-50 dark:bg-brand-500/10" : "hover:bg-slate-100 dark:hover:bg-slate-800")}>
                <button onClick={() => (setFolderId(f.id), setPage(1))} className={cx("flex flex-1 items-center gap-2 whitespace-nowrap px-3 py-1.5 text-left text-sm", folderId === f.id && "font-medium text-brand-700 dark:text-brand-300")}>
                  <I.IFolder className="h-4 w-4" />{f.name}<span className="ml-auto text-xs muted">{f._count.videos}</span>
                </button>
                <button className="hidden p-1 text-slate-400 hover:text-slate-700 group-hover:block" onClick={() => (setFolderName(f.name), setFolderModal({ mode: "rename", folder: f }))} aria-label={`Rename ${f.name}`}><I.IEdit className="h-3.5 w-3.5" /></button>
                <button className="hidden p-1 pr-2 text-slate-400 hover:text-rose-600 group-hover:block" onClick={() => deleteFolder(f)} aria-label={`Delete ${f.name}`}><I.ITrash className="h-3.5 w-3.5" /></button>
              </div>
            ))}
          </div>
        </aside>

        <div>
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <div className="relative min-w-[200px] flex-1">
              <I.ISearch className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by title or filename" className="pl-9" aria-label="Search videos" />
            </div>
            <Select value={status} onChange={(e) => (setStatus(e.target.value), setPage(1))} className="w-auto" aria-label="Filter by status">
              <option value="">Any status</option><option value="READY">Ready</option><option value="PROCESSING">Processing</option><option value="UPLOADING">Uploading</option><option value="FAILED">Failed</option>
            </Select>
            <Select value={platform} onChange={(e) => (setPlatform(e.target.value), setPage(1))} className="w-auto" aria-label="Filter by platform">
              <option value="">Any platform</option>
              {PLATFORM_ORDER.map((p) => <option key={p} value={p}>{PLATFORM_META[p].label}</option>)}
            </Select>
            <Select value={sort} onChange={(e) => setSort(e.target.value)} className="w-auto" aria-label="Sort">
              <option value="new">Newest</option><option value="old">Oldest</option><option value="name">Name</option><option value="size">Largest</option>
            </Select>
          </div>

          {selected.size > 0 && (
            <div className="sticky top-16 z-10 mb-4 flex flex-wrap items-center gap-2 rounded-lg border border-brand-200 bg-brand-50 px-4 py-2 dark:border-brand-500/30 dark:bg-brand-950">
              <span className="text-sm font-medium">{selected.size} selected</span>
              <div className="flex-1" />
              <Button size="sm" variant="secondary" onClick={() => router.push(`/bulk?videos=${[...selected].join(",")}`)}><I.IStack className="h-4 w-4" />Schedule</Button>
              <Select className="w-auto py-1 text-xs" value="__" onChange={(e) => moveSelected(e.target.value)} disabled={busy} aria-label="Move to folder">
                <option value="__" disabled>Move to…</option>
                <option value="">No folder</option>
                {folders.data?.folders.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
              </Select>
              <Button size="sm" variant="danger" onClick={() => setConfirmDelete(true)} disabled={busy}><I.ITrash className="h-4 w-4" />Delete</Button>
              <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>Clear</Button>
            </div>
          )}

          {loading && !data ? (
            <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-4">{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="aspect-video" />)}</div>
          ) : items.length === 0 ? (
            <div className="card"><EmptyState icon={<I.ILibrary />} title={debounced || status || platform || folderId ? "No videos match these filters" : "Your library is empty"} description="Upload a video to get started." action={<Link href="/upload"><Button size="sm">Upload</Button></Link>} /></div>
          ) : (
            <>
              <div className="mb-2"><Checkbox checked={allOnPage} onChange={(v) => setSelected((s) => { const n = new Set(s); items.forEach((i) => (v ? n.add(i.id) : n.delete(i.id))); return n; })} label={<span className="text-xs muted">Select all on this page</span>} /></div>
              <ul className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-4">
                {items.map((v) => (
                  <li key={v.id} className={cx("card group relative overflow-hidden p-2", selected.has(v.id) && "ring-2 ring-brand-500")}>
                    <div className="absolute left-3 top-3 z-10"><input type="checkbox" className="h-4 w-4 rounded border-slate-300 text-brand-600" checked={selected.has(v.id)} onChange={() => toggle(v.id)} aria-label={`Select ${v.title}`} /></div>
                    <Link href={`/library/${v.id}`} className="block">
                      <VideoThumb video={v} />
                      <div className="px-1 pb-1 pt-2">
                        <p className="truncate text-sm font-medium" title={v.title}>{v.title}</p>
                        <div className="mt-1 flex items-center gap-2 text-xs muted">
                          <span>{fmtBytes(Number(v.sizeBytes))}</span><span>·</span><span>{fmtRelative(v.createdAt)}</span>
                        </div>
                        <div className="mt-1.5 flex min-h-5 items-center gap-1.5">
                          <VideoStatusBadge status={v.status} aiStatus={v.aiStatus} />
                          {v.platforms.map((p: any) => <PlatformIcon key={p} platform={p} className="h-3.5 w-3.5" />)}
                          {v.folder && <span className="ml-auto truncate text-xs muted">{v.folder.name}</span>}
                        </div>
                      </div>
                    </Link>
                  </li>
                ))}
              </ul>
              {pages > 1 && (
                <div className="mt-6 flex items-center justify-center gap-2">
                  <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
                  <span className="text-sm muted">Page {page} of {pages}</span>
                  <Button size="sm" variant="secondary" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</Button>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      <Modal open={Boolean(folderModal)} onClose={() => setFolderModal(null)} title={folderModal?.mode === "rename" ? "Rename folder" : "New folder"} footer={<><Button variant="secondary" onClick={() => setFolderModal(null)}>Cancel</Button><Button onClick={saveFolder} disabled={!folderName.trim()}>Save</Button></>}>
        <Field label="Folder name" htmlFor="fname"><Input id="fname" value={folderName} onChange={(e) => setFolderName(e.target.value)} maxLength={60} autoFocus onKeyDown={(e) => e.key === "Enter" && folderName.trim() && saveFolder()} /></Field>
      </Modal>
      <Modal open={confirmDelete} onClose={() => setConfirmDelete(false)} title={`Delete ${selected.size} video${selected.size === 1 ? "" : "s"}?`} footer={<><Button variant="secondary" onClick={() => setConfirmDelete(false)}>Cancel</Button><Button variant="danger" loading={busy} onClick={deleteSelected}>Delete</Button></>}>
        <p className="text-sm muted">The files are removed from storage. Upcoming posts for these videos are cancelled; publishing history is kept. Posts already on social platforms are not affected. Videos that are publishing right now can't be deleted.</p>
      </Modal>
    </div>
  );
}
