"use client";
import { useEffect, useState } from "react";
import { api } from "./api";
import { useApi } from "./hooks";
import { useToast } from "./toast";
import { Alert, Badge, Button, Card, Field, Input, Spinner, Textarea, cx } from "./ui";
import { fmtRelative } from "./format";
import * as I from "./icons";

export type Preferred = { title: string; caption: string; description: string; hashtags: string[] };
type Suggestion = { id: string; provider: string; model: string; summary: string; titles: string[]; captions: string[]; hashtags: string[]; description: string; platformDescriptions: any; createdAt: string };

/**
 * Shows AI suggestions generated from the video itself. The user picks/edits and saves a
 * "preferred" version; nothing here schedules or publishes anything.
 */
export function AiPanel({ video, onSaved }: { video: any; onSaved?: (p: Preferred) => void }) {
  const toast = useToast();
  const [polling, setPolling] = useState(video.aiStatus === "QUEUED" || video.aiStatus === "RUNNING");
  const { data, reload } = useApi<{ aiStatus: string; aiError: string | null; suggestions: Suggestion[] }>(`/api/videos/${video.id}/suggestions`, { pollMs: polling ? 3000 : undefined });
  const [idx, setIdx] = useState(0);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [pref, setPref] = useState<Preferred>({
    title: video.preferredTitle ?? "",
    caption: video.preferredCaption ?? "",
    description: video.preferredDescription ?? "",
    hashtags: video.preferredHashtags ?? [],
  });
  const [tagInput, setTagInput] = useState("");
  const [dirty, setDirty] = useState(false);

  const status = data?.aiStatus ?? video.aiStatus;
  useEffect(() => setPolling(status === "QUEUED" || status === "RUNNING"), [status]);
  const s = data?.suggestions[idx];

  const generate = async () => {
    setBusy(true);
    try {
      await api(`/api/videos/${video.id}/analyze`, { body: { notes: notes.trim() || undefined } });
      setPolling(true);
      setIdx(0);
      void reload();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const set = (p: Partial<Preferred>) => (setPref((x) => ({ ...x, ...p })), setDirty(true));
  const save = async () => {
    setBusy(true);
    try {
      await api(`/api/videos/${video.id}`, { method: "PATCH", body: { preferredTitle: pref.title || null, preferredCaption: pref.caption || null, preferredDescription: pref.description || null, preferredHashtags: pref.hashtags } });
      setDirty(false);
      toast.success("Saved. These texts will pre-fill new posts for this video.");
      onSaved?.(pref);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const addTag = (t: string) => {
    const tags = t.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean).map((x) => (x.startsWith("#") ? x : `#${x}`));
    if (tags.length) set({ hashtags: [...new Set([...pref.hashtags, ...tags])].slice(0, 30) });
    setTagInput("");
  };

  const pick = (label: string, active: boolean, onClick: () => void, text: string) => (
    <button type="button" onClick={onClick} className={cx("w-full rounded-lg border px-3 py-2 text-left text-sm transition-colors", active ? "border-brand-500 bg-brand-50 dark:bg-brand-500/10" : "border-slate-200 hover:border-slate-300 dark:border-slate-700 dark:hover:border-slate-600")} aria-pressed={active} aria-label={label}>
      {text}
    </button>
  );

  return (
    <div className="space-y-4">
      <Card title={<span className="inline-flex items-center gap-2"><I.ISparkles className="h-4 w-4 text-violet-500" />AI suggestions</span>} action={data?.suggestions.length ? <span className="text-xs muted">{data.suggestions.length} version{data.suggestions.length > 1 ? "s" : ""}</span> : null}>
        {video.status !== "READY" ? (
          <p className="text-sm muted">Suggestions are available once the video has finished processing.</p>
        ) : (
          <>
            {(status === "QUEUED" || status === "RUNNING") && (
              <div className="mb-4 flex items-center gap-3 rounded-lg bg-violet-50 px-4 py-3 text-sm text-violet-800 dark:bg-violet-500/10 dark:text-violet-200"><Spinner className="h-4 w-4" />Watching your video and writing suggestions. This usually takes under a minute.</div>
            )}
            {status === "FAILED" && data?.aiError && <div className="mb-4"><Alert tone="red" title="Analysis failed">{data.aiError}</Alert></div>}
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional context, e.g. 'recipe for beginners, brand: Lahore Eats'" maxLength={1000} aria-label="Context for the AI" />
              <Button onClick={generate} loading={busy && !dirty} disabled={status === "QUEUED" || status === "RUNNING"} variant={data?.suggestions.length ? "secondary" : "primary"} className="shrink-0">
                <I.ISparkles className="h-4 w-4" />{data?.suggestions.length ? "Regenerate" : "Generate"}
              </Button>
            </div>
            <p className="mt-2 text-xs muted">Suggestions describe only what's in the video. They're never published until you choose and approve them.</p>

            {s && (
              <div className="mt-5 space-y-5">
                {data!.suggestions.length > 1 && (
                  <div className="flex flex-wrap gap-1">
                    {data!.suggestions.map((x, i) => (
                      <button key={x.id} onClick={() => setIdx(i)} className={cx("rounded-md px-2 py-1 text-xs", i === idx ? "bg-slate-900 text-white dark:bg-white dark:text-slate-900" : "bg-slate-100 dark:bg-slate-800")}>{i === 0 ? "Latest" : fmtRelative(x.createdAt)}</button>
                    ))}
                  </div>
                )}
                <div className="rounded-lg bg-slate-50 p-3 text-sm dark:bg-slate-800/60"><span className="font-medium">What the AI saw: </span><span className="muted">{s.summary}</span></div>
                <div>
                  <p className="label">Titles <span className="font-normal muted">(click to use)</span></p>
                  <div className="space-y-1.5">{s.titles.map((t, i) => <div key={i}>{pick(`Use title ${i + 1}`, pref.title === t, () => set({ title: t }), t)}</div>)}</div>
                </div>
                <div>
                  <p className="label">Captions</p>
                  <div className="space-y-1.5">{s.captions.map((c, i) => <div key={i}>{pick(`Use caption ${i + 1}`, pref.caption === c, () => set({ caption: c }), c)}</div>)}</div>
                </div>
                <div>
                  <p className="label">Hashtags</p>
                  <div className="flex flex-wrap gap-1.5">
                    {s.hashtags.map((h) => {
                      const on = pref.hashtags.includes(h);
                      return <button key={h} type="button" onClick={() => set({ hashtags: on ? pref.hashtags.filter((x) => x !== h) : [...pref.hashtags, h] })} className={cx("rounded-full border px-2.5 py-0.5 text-xs", on ? "border-brand-500 bg-brand-50 text-brand-700 dark:bg-brand-500/10 dark:text-brand-300" : "border-slate-200 dark:border-slate-700")} aria-pressed={on}>{h}</button>;
                    })}
                  </div>
                </div>
                <div>
                  <p className="label">Description</p>
                  {pick("Use description", pref.description === s.description, () => set({ description: s.description }), s.description)}
                </div>
                {s.platformDescriptions && Object.keys(s.platformDescriptions).length > 0 && (
                  <details className="rounded-lg border border-slate-200 p-3 text-sm dark:border-slate-700">
                    <summary className="cursor-pointer font-medium">Platform-specific versions</summary>
                    <div className="mt-3 space-y-3">
                      {Object.entries(s.platformDescriptions as Record<string, Record<string, string>>).map(([k, v]) => (
                        <div key={k}>
                          <Badge>{k}</Badge>
                          {Object.entries(v ?? {}).map(([f, text]) => <p key={f} className="mt-1 whitespace-pre-wrap text-sm"><span className="muted">{f}: </span>{text}</p>)}
                        </div>
                      ))}
                    </div>
                    <p className="mt-3 text-xs muted">These pre-fill the matching platform when you add it in the composer.</p>
                  </details>
                )}
                <p className="text-xs muted">Generated by {s.provider} ({s.model}) {fmtRelative(s.createdAt)}.</p>
              </div>
            )}
          </>
        )}
      </Card>

      <Card title="Your preferred text" action={dirty ? <Badge tone="amber">Unsaved</Badge> : null}>
        <div className="space-y-4">
          <Field label="Title" htmlFor="p-title" hint={`${pref.title.length}/100 recommended`}><Input id="p-title" value={pref.title} onChange={(e) => set({ title: e.target.value })} maxLength={300} /></Field>
          <Field label="Caption" htmlFor="p-caption"><Textarea id="p-caption" value={pref.caption} onChange={(e) => set({ caption: e.target.value })} rows={4} maxLength={10000} /></Field>
          <Field label="Description (YouTube / long form)" htmlFor="p-desc"><Textarea id="p-desc" value={pref.description} onChange={(e) => set({ description: e.target.value })} rows={4} maxLength={10000} /></Field>
          <div>
            <label className="label" htmlFor="p-tags">Hashtags</label>
            <div className="flex flex-wrap gap-1.5">
              {pref.hashtags.map((h) => (
                <span key={h} className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs dark:bg-slate-800">{h}<button onClick={() => set({ hashtags: pref.hashtags.filter((x) => x !== h) })} aria-label={`Remove ${h}`} className="text-slate-400 hover:text-slate-700">×</button></span>
              ))}
            </div>
            <Input id="p-tags" className="mt-2" value={tagInput} onChange={(e) => setTagInput(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === ",") { e.preventDefault(); addTag(tagInput); } }} onBlur={() => tagInput && addTag(tagInput)} placeholder="Add hashtags, press Enter" />
          </div>
          <Button onClick={save} loading={busy && dirty} disabled={!dirty}>Save preferred version</Button>
        </div>
      </Card>
    </div>
  );
}
