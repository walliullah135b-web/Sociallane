"use client";
import { useEffect, useMemo, useState } from "react";
import { DateTime } from "luxon";
import { PLATFORM_SPECS } from "@/lib/video/specs";
import { composeBody, xWeightedLength } from "@/lib/safety/content";
import { api } from "./api";
import { useToast } from "./toast";
import { useUser } from "./user-context";
import { Alert, Badge, Button, Checkbox, Field, Input, Modal, Select, Spinner, Textarea, Toggle, cx } from "./ui";
import { PlatformIcon, PLATFORM_META, type PlatformKey } from "./platform";
import { localParts } from "./format";

export type Options = Record<string, any>;
export type Content = { title: string; caption: string; description: string; hashtags: string[] };
export type Verdict = { key: string; accountId: string; platform: PlatformKey; scheduledAt: string; errors: string[]; warnings: string[] };
export type Account = { id: string; platform: PlatformKey; displayName: string; username?: string | null; status: string };

export function defaultOptions(platform: PlatformKey): Options {
  // Platform-required choices (YouTube audience/visibility, TikTok privacy & music consent) are
  // deliberately left unset so the user makes them explicitly.
  if (platform === "INSTAGRAM") return { shareToFeed: true };
  if (platform === "YOUTUBE") return { notifySubscribers: true, uploadThumbnail: true };
  if (platform === "TIKTOK") return { disableComment: true, disableDuet: true, disableStitch: true };
  return {};
}

export function aiTextFor(platform: PlatformKey, suggestion: any, base: Content): Content {
  const p = suggestion?.platformDescriptions ?? {};
  const c = { ...base };
  if (platform === "YOUTUBE" && p.youtube) {
    if (p.youtube.title && !base.title) c.title = p.youtube.title;
    if (p.youtube.description && !base.description) c.description = p.youtube.description;
  }
  const key = ({ TIKTOK: "tiktok", INSTAGRAM: "instagram", FACEBOOK: "facebook" } as Record<string, string>)[platform];
  if (key && p[key]?.caption && !base.caption) c.caption = p[key].caption;
  if (platform === "X" && p.x?.text && !base.caption) c.caption = p.x.text;
  return c;
}

function Counter({ n, max }: { n: number; max?: number }) {
  if (!max) return <span className="text-xs muted">{n}</span>;
  return <span className={cx("text-xs tabular-nums", n > max ? "font-semibold text-rose-600" : n > max * 0.9 ? "text-amber-600" : "muted")}>{n}/{max}</span>;
}

export function ContentFields({ platform, value, onChange, idPrefix }: { platform: PlatformKey; value: Content; onChange: (c: Content) => void; idPrefix: string }) {
  const spec = PLATFORM_SPECS[platform];
  const body = composeBody(platform, value);
  const bodyLen = platform === "X" ? xWeightedLength(body) : [...body].length;
  const showTitle = platform === "YOUTUBE" || platform === "FACEBOOK";
  const [tagText, setTagText] = useState(value.hashtags.join(" "));
  useEffect(() => setTagText(value.hashtags.join(" ")), [value.hashtags]);
  return (
    <div className="space-y-3">
      {showTitle && (
        <Field label={<span className="flex justify-between">Title{platform === "YOUTUBE" && " (required)"}<Counter n={[...value.title].length} max={spec.titleMax} /></span>} htmlFor={`${idPrefix}-title`}>
          <Input id={`${idPrefix}-title`} value={value.title} onChange={(e) => onChange({ ...value, title: e.target.value })} maxLength={300} />
        </Field>
      )}
      {platform === "YOUTUBE" ? (
        <Field label={<span className="flex justify-between">Description<Counter n={bodyLen} max={spec.descriptionMax ?? spec.captionMax} /></span>} htmlFor={`${idPrefix}-desc`}>
          <Textarea id={`${idPrefix}-desc`} value={value.description} onChange={(e) => onChange({ ...value, description: e.target.value })} rows={4} />
        </Field>
      ) : (
        <Field label={<span className="flex justify-between">{platform === "X" ? "Post text" : "Caption"}<Counter n={bodyLen} max={spec.captionMax} /></span>} htmlFor={`${idPrefix}-caption`} hint={platform === "X" ? "Includes hashtags. Links count as 23 characters." : "Count includes hashtags."}>
          <Textarea id={`${idPrefix}-caption`} value={value.caption} onChange={(e) => onChange({ ...value, caption: e.target.value })} rows={platform === "X" ? 3 : 4} />
        </Field>
      )}
      <Field label={<span className="flex justify-between">Hashtags<Counter n={value.hashtags.length} max={spec.maxHashtags} /></span>} htmlFor={`${idPrefix}-tags`} hint="Separate with spaces. A few relevant tags beat many generic ones.">
        <Input
          id={`${idPrefix}-tags`}
          value={tagText}
          onChange={(e) => setTagText(e.target.value)}
          onBlur={() => onChange({ ...value, hashtags: tagText.split(/[\s,]+/).filter(Boolean).map((t) => (t.startsWith("#") ? t : `#${t}`)) })}
        />
      </Field>
    </div>
  );
}

type CreatorInfo = { creator_nickname: string; creator_username?: string; privacy_level_options: string[]; comment_disabled: boolean; duet_disabled: boolean; stitch_disabled: boolean; max_video_post_duration_sec: number };
const TT_PRIVACY: Record<string, string> = { PUBLIC_TO_EVERYONE: "Everyone", MUTUAL_FOLLOW_FRIENDS: "Friends", FOLLOWER_OF_CREATOR: "Followers", SELF_ONLY: "Only me" };

function TikTokOptions({ accountId, value, set, durationSec }: { accountId: string; value: Options; set: (p: Options) => void; durationSec?: number | null }) {
  const [info, setInfo] = useState<CreatorInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    api<{ info: CreatorInfo }>(`/api/accounts/${accountId}/creator-info`).then((r) => live && setInfo(r.info)).catch((e) => live && setError(e.message));
    return () => { live = false; };
  }, [accountId]);
  const disclose = Boolean(value.yourBrand || value.brandedContent || value.__disclose);
  if (error) return <Alert tone="red" title="Couldn't load TikTok account details">{error}</Alert>;
  if (!info) return <div className="flex items-center gap-2 text-sm muted"><Spinner className="h-4 w-4" />Loading TikTok settings…</div>;
  const tooLong = durationSec != null && durationSec > info.max_video_post_duration_sec;
  return (
    <div className="space-y-3 text-sm">
      <p>Posting to <strong>{info.creator_nickname}</strong>{info.creator_username ? ` (@${info.creator_username})` : ""}</p>
      {tooLong && <Alert tone="red">This video is longer than this account's TikTok limit of {info.max_video_post_duration_sec} seconds.</Alert>}
      <Field label="Who can view this video" htmlFor={`tt-priv-${accountId}`}>
        <Select id={`tt-priv-${accountId}`} value={value.privacyLevel ?? ""} onChange={(e) => set({ privacyLevel: e.target.value || undefined })}>
          <option value="">Choose…</option>
          {info.privacy_level_options.map((p) => <option key={p} value={p} disabled={p === "SELF_ONLY" && Boolean(value.brandedContent)}>{TT_PRIVACY[p] ?? p}</option>)}
        </Select>
      </Field>
      <div className="flex flex-wrap gap-4">
        <Checkbox label="Allow comments" checked={!value.disableComment} disabled={info.comment_disabled} onChange={(v) => set({ disableComment: !v })} />
        <Checkbox label="Allow Duet" checked={!value.disableDuet} disabled={info.duet_disabled} onChange={(v) => set({ disableDuet: !v })} />
        <Checkbox label="Allow Stitch" checked={!value.disableStitch} disabled={info.stitch_disabled} onChange={(v) => set({ disableStitch: !v })} />
      </div>
      <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-700">
        <Toggle label="Disclose video content" description="Turn on if this video promotes yourself, a brand, product or service." checked={disclose} onChange={(v) => set(v ? { __disclose: true } : { __disclose: undefined, yourBrand: undefined, brandedContent: undefined })} />
        {disclose && (
          <div className="mt-3 space-y-2">
            <Checkbox label="Your brand: you're promoting yourself or your own business" checked={Boolean(value.yourBrand)} onChange={(v) => set({ yourBrand: v || undefined })} />
            <Checkbox label="Branded content: you're promoting another brand or a third party" checked={Boolean(value.brandedContent)} onChange={(v) => set({ brandedContent: v || undefined })} />
            {value.brandedContent ? <p className="text-xs muted">Your video will be labelled "Paid partnership". Branded content can't be private.</p> : value.yourBrand ? <p className="text-xs muted">Your video will be labelled "Promotional content".</p> : <p className="text-xs text-amber-600">Choose at least one option, or turn disclosure off.</p>}
          </div>
        )}
      </div>
      <Checkbox label="This video contains AI-generated content" checked={Boolean(value.aiGeneratedContent)} onChange={(v) => set({ aiGeneratedContent: v || undefined })} />
      <label className="flex items-start gap-2">
        <input type="checkbox" className="mt-0.5 h-4 w-4 rounded border-slate-300 text-brand-600" checked={Boolean(value.musicConsent)} onChange={(e) => set({ musicConsent: e.target.checked || undefined })} />
        <span>
          By posting, I agree to TikTok's{" "}
          {value.brandedContent && <><a className="link" href="https://www.tiktok.com/legal/page/global/bc-policy/en" target="_blank" rel="noreferrer">Branded Content Policy</a> and </>}
          <a className="link" href="https://www.tiktok.com/legal/page/global/music-usage-confirmation/en" target="_blank" rel="noreferrer">Music Usage Confirmation</a>.
        </span>
      </label>
      <p className="text-xs muted">After publishing, TikTok may take a few minutes to process the video before it appears on the profile.</p>
    </div>
  );
}

const YT_CATEGORIES: [string, string][] = [["22", "People & Blogs"], ["24", "Entertainment"], ["26", "Howto & Style"], ["27", "Education"], ["28", "Science & Technology"], ["10", "Music"], ["17", "Sports"], ["20", "Gaming"], ["19", "Travel & Events"], ["15", "Pets & Animals"], ["1", "Film & Animation"], ["25", "News & Politics"]];

export function PlatformOptions({ platform, accountId, value, onChange, durationSec }: { platform: PlatformKey; accountId: string; value: Options; onChange: (o: Options) => void; durationSec?: number | null }) {
  const set = (p: Options) => {
    const next = { ...value, ...p };
    for (const k of Object.keys(next)) if (next[k] === undefined) delete next[k];
    onChange(next);
  };
  if (platform === "TIKTOK") return <TikTokOptions accountId={accountId} value={value} set={set} durationSec={durationSec} />;
  if (platform === "YOUTUBE")
    return (
      <div className="space-y-3 text-sm">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Visibility" htmlFor={`yt-priv-${accountId}`}>
            <Select id={`yt-priv-${accountId}`} value={value.privacy ?? ""} onChange={(e) => set({ privacy: e.target.value || undefined })}>
              <option value="">Choose…</option><option value="public">Public</option><option value="unlisted">Unlisted</option><option value="private">Private</option>
            </Select>
          </Field>
          <Field label="Category" htmlFor={`yt-cat-${accountId}`}>
            <Select id={`yt-cat-${accountId}`} value={value.categoryId ?? "22"} onChange={(e) => set({ categoryId: e.target.value })}>
              {YT_CATEGORIES.map(([id, l]) => <option key={id} value={id}>{l}</option>)}
            </Select>
          </Field>
        </div>
        <fieldset>
          <legend className="label">Audience (required)</legend>
          <div className="flex flex-wrap gap-4">
            <label className="flex items-center gap-2"><input type="radio" name={`mfk-${accountId}`} checked={value.madeForKids === true} onChange={() => set({ madeForKids: true })} />Yes, it's made for kids</label>
            <label className="flex items-center gap-2"><input type="radio" name={`mfk-${accountId}`} checked={value.madeForKids === false} onChange={() => set({ madeForKids: false })} />No, it's not made for kids</label>
          </div>
        </fieldset>
        <Field label="Tags" htmlFor={`yt-tags-${accountId}`} hint="Comma separated, optional.">
          <Input id={`yt-tags-${accountId}`} defaultValue={(value.tags ?? []).join(", ")} onBlur={(e) => set({ tags: e.target.value.split(",").map((t) => t.trim()).filter(Boolean).slice(0, 30) })} />
        </Field>
        <div className="flex flex-wrap gap-4">
          <Checkbox label="Notify subscribers" checked={value.notifySubscribers !== false} onChange={(v) => set({ notifySubscribers: v })} />
          <Checkbox label="Upload our thumbnail" checked={value.uploadThumbnail !== false} onChange={(v) => set({ uploadThumbnail: v })} />
          <Checkbox label="Contains realistic altered or synthetic media" checked={Boolean(value.containsSyntheticMedia)} onChange={(v) => set({ containsSyntheticMedia: v })} />
        </div>
        <p className="text-xs muted">Custom thumbnails need a verified YouTube channel. YouTube may keep uploads from unverified API projects private; SocialLane reports the visibility YouTube actually applied.</p>
      </div>
    );
  if (platform === "INSTAGRAM")
    return <Checkbox label="Also show this Reel in the main profile grid" checked={value.shareToFeed !== false} onChange={(v) => set({ shareToFeed: v })} />;
  if (platform === "FACEBOOK") return <p className="text-sm muted">Posted as a video on the Facebook Page.</p>;
  return <p className="text-sm muted">Each post on X is billed to the app owner by X (pay-per-use API).</p>;
}

/** Strips UI-only keys before sending options to the server (its schema is strict). */
export function cleanOptions(o: Options): Options {
  const { __disclose, ...rest } = o;
  void __disclose;
  return rest;
}

export function VerdictList({ verdicts, accounts }: { verdicts: Verdict[]; accounts: Account[] }) {
  const relevant = verdicts.filter((v) => v.errors.length || v.warnings.length);
  if (!relevant.length) return <Alert tone="green">All checks passed.</Alert>;
  return (
    <div className="space-y-2">
      {relevant.map((v) => {
        const a = accounts.find((x) => x.id === v.accountId);
        return (
          <div key={v.key} className={cx("rounded-lg border p-3 text-sm", v.errors.length ? "border-rose-200 bg-rose-50 dark:border-rose-500/30 dark:bg-rose-500/10" : "border-amber-200 bg-amber-50 dark:border-amber-500/30 dark:bg-amber-500/10")}>
            <p className="mb-1 flex items-center gap-2 font-medium"><PlatformIcon platform={v.platform} />{a?.displayName ?? PLATFORM_META[v.platform].label}</p>
            <ul className="space-y-0.5">
              {v.errors.map((e, i) => <li key={`e${i}`} className="text-rose-700 dark:text-rose-300">✕ {e}</li>)}
              {v.warnings.map((w, i) => <li key={`w${i}`} className="text-amber-800 dark:text-amber-200">! {w}</li>)}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

type Target = { accountId: string; date: string; time: string; content: Content; options: Options };

export function Composer({ video, accounts, suggestion, onDone }: { video: any; accounts: Account[]; suggestion?: any; onDone: () => void }) {
  const user = useUser();
  const toast = useToast();
  const base: Content = { title: video.preferredTitle || video.title || "", caption: video.preferredCaption || "", description: video.preferredDescription || video.preferredCaption || "", hashtags: video.preferredHashtags ?? [] };
  const tomorrow = DateTime.now().setZone(user.timezone).plus({ days: 1 });
  const [targets, setTargets] = useState<Target[]>([]);
  const [verdicts, setVerdicts] = useState<Verdict[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const active = accounts.filter((a) => a.status === "ACTIVE");
  const usedAi = Boolean(suggestion);

  const toggleAccount = (a: Account) => {
    setVerdicts(null);
    setTargets((ts) =>
      ts.some((t) => t.accountId === a.id)
        ? ts.filter((t) => t.accountId !== a.id)
        : [...ts, { accountId: a.id, date: tomorrow.toISODate()!, time: "18:00", content: aiTextFor(a.platform, suggestion, base), options: defaultOptions(a.platform) }],
    );
  };
  const update = (id: string, p: Partial<Target>) => (setVerdicts(null), setTargets((ts) => ts.map((t) => (t.accountId === id ? { ...t, ...p } : t))));
  const applyAll = (src: Target) => setTargets((ts) => ts.map((t) => ({ ...t, date: src.date, time: src.time })));

  const payload = (mode: "draft" | "submit" | "approve") => ({
    videoId: video.id,
    aiGenerated: usedAi,
    mode,
    targets: targets.map((t) => ({ accountId: t.accountId, date: t.date, time: t.time, ...t.content, options: cleanOptions(t.options) })),
  });

  const check = async () => {
    setBusy("check");
    try {
      const r = await api<{ verdicts: Verdict[] }>("/api/posts/check", { body: payload("approve") });
      setVerdicts(r.verdicts);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const submit = async (mode: "draft" | "submit" | "approve") => {
    setBusy(mode);
    try {
      const r = await api<{ created: any[]; verdicts: Verdict[]; blocked: boolean }>("/api/posts", { body: payload(mode) });
      setVerdicts(r.verdicts);
      if (r.blocked) toast.error("Fix the problems below first.");
      else {
        toast.success(mode === "approve" ? `Scheduled ${r.created.length} post${r.created.length > 1 ? "s" : ""}` : mode === "draft" ? "Saved as draft" : "Sent for approval");
        setTargets([]);
        setVerdicts(null);
        onDone();
      }
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  if (!active.length)
    return <Alert tone="blue" title="No active accounts">Connect an account on <a className="underline" href="/accounts">Connected Accounts</a> to schedule this video.</Alert>;

  return (
    <div className="space-y-4">
      <div>
        <p className="label">Publish to</p>
        <div className="flex flex-wrap gap-2">
          {active.map((a) => {
            const on = targets.some((t) => t.accountId === a.id);
            return (
              <button key={a.id} type="button" onClick={() => toggleAccount(a)} aria-pressed={on} className={cx("inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm", on ? "border-brand-500 bg-brand-50 dark:bg-brand-500/10" : "border-slate-200 hover:border-slate-300 dark:border-slate-700")}>
                <PlatformIcon platform={a.platform} />{a.displayName}
              </button>
            );
          })}
        </div>
      </div>

      {targets.map((t) => {
        const a = accounts.find((x) => x.id === t.accountId)!;
        return (
          <div key={t.accountId} className="rounded-xl border border-slate-200 dark:border-slate-700">
            <div className="flex items-center gap-2 border-b border-slate-100 px-4 py-2.5 dark:border-slate-800">
              <PlatformIcon platform={a.platform} className="h-5 w-5" />
              <span className="font-medium">{a.displayName}</span>
              <span className="text-sm muted">{PLATFORM_META[a.platform].label}</span>
            </div>
            <div className="grid gap-4 p-4 md:grid-cols-2">
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2">
                  <Field label="Date" htmlFor={`d-${a.id}`}><Input id={`d-${a.id}`} type="date" value={t.date} onChange={(e) => update(a.id, { date: e.target.value })} /></Field>
                  <Field label={`Time (${user.timezone})`} htmlFor={`t-${a.id}`}><Input id={`t-${a.id}`} type="time" value={t.time} onChange={(e) => update(a.id, { time: e.target.value })} /></Field>
                </div>
                {targets.length > 1 && <button type="button" className="link text-xs" onClick={() => applyAll(t)}>Use this date and time for all platforms</button>}
                <ContentFields platform={a.platform} value={t.content} onChange={(c) => update(a.id, { content: c })} idPrefix={a.id} />
              </div>
              <div>
                <p className="label">{PLATFORM_META[a.platform].label} settings</p>
                <PlatformOptions platform={a.platform} accountId={a.id} value={t.options} onChange={(o) => update(a.id, { options: o })} durationSec={video.durationSec} />
              </div>
            </div>
          </div>
        );
      })}

      {verdicts && <VerdictList verdicts={verdicts} accounts={accounts} />}

      {targets.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4 dark:border-slate-800">
          <Button variant="secondary" onClick={check} loading={busy === "check"}>Check</Button>
          <div className="flex-1" />
          <Button variant="ghost" onClick={() => submit("draft")} loading={busy === "draft"}>Save draft</Button>
          <Button variant="secondary" onClick={() => submit("submit")} loading={busy === "submit"}>Send for approval</Button>
          <Button onClick={() => submit("approve")} loading={busy === "approve"}>Approve &amp; schedule</Button>
        </div>
      )}
      {targets.length > 0 && <p className="text-xs muted">"Approve &amp; schedule" confirms you've reviewed exactly what will be published. Posts go out at the chosen time, spaced by your account limits.</p>}
    </div>
  );
}

/** Edit / reschedule a single existing post. Content changes after approval require re-approval. */
export function EditPostModal({ post, onClose, onSaved }: { post: any | null; onClose: () => void; onSaved: () => void }) {
  const user = useUser();
  const toast = useToast();
  const [state, setState] = useState<{ date: string; time: string; content: Content; options: Options } | null>(null);
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!post) return setState(null);
    const { date, time } = localParts(post.scheduledAt, user.timezone);
    setState({ date, time, content: { title: post.title ?? "", caption: post.caption ?? "", description: post.description ?? "", hashtags: post.hashtags ?? [] }, options: post.options ?? {} });
    setVerdict(null);
  }, [post, user.timezone]);
  const save = async () => {
    if (!state) return;
    setBusy(true);
    try {
      const r = await api<{ verdict: Verdict; blocked: boolean; post: any }>(`/api/posts/${post.id}`, { method: "PATCH", body: { date: state.date, time: state.time, ...state.content, options: cleanOptions(state.options) } });
      setVerdict(r.verdict);
      if (r.blocked) toast.error("Fix the problems shown first.");
      else {
        toast.success(r.post.status === "AWAITING_APPROVAL" && post.status === "SCHEDULED" ? "Saved. The content changed, so it needs approval again." : "Saved");
        onSaved();
        onClose();
      }
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const platform = post?.platform as PlatformKey;
  return (
    <Modal open={Boolean(post && state)} onClose={onClose} wide title={post ? <span className="flex items-center gap-2"><PlatformIcon platform={platform} />Edit post · {post.socialAccount?.displayName}</span> : ""} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} loading={busy}>Save</Button></>}>
      {state && post && (
        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <Field label="Date" htmlFor="e-date"><Input id="e-date" type="date" value={state.date} onChange={(e) => setState({ ...state, date: e.target.value })} /></Field>
              <Field label={`Time (${user.timezone})`} htmlFor="e-time"><Input id="e-time" type="time" value={state.time} onChange={(e) => setState({ ...state, time: e.target.value })} /></Field>
            </div>
            <ContentFields platform={platform} value={state.content} onChange={(c) => setState({ ...state, content: c })} idPrefix="edit" />
          </div>
          <div className="space-y-3">
            <PlatformOptions platform={platform} accountId={post.socialAccountId} value={state.options} onChange={(o) => setState({ ...state, options: o })} durationSec={post.video?.durationSec} />
            {post.approvedAt && <Badge tone="amber">Changing the text or settings will require approval again</Badge>}
            {verdict && <VerdictList verdicts={[verdict]} accounts={[{ id: post.socialAccountId, platform, displayName: post.socialAccount?.displayName ?? "", status: "ACTIVE" }]} />}
          </div>
        </div>
      )}
    </Modal>
  );
}

export function useAccounts() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  useEffect(() => {
    api<{ accounts: Account[] }>("/api/accounts").then((r) => setAccounts(r.accounts)).catch(() => {});
  }, []);
  return useMemo(() => accounts, [accounts]);
}
