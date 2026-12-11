"use client";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { api } from "@/components/api";
import { useApi } from "@/components/hooks";
import { useToast } from "@/components/toast";
import { Alert, Button, Card, Field, Input, Modal, PageHeader, Select, Toggle } from "@/components/ui";

export function SettingsView() {
  const router = useRouter();
  const toast = useToast();
  const { data, setData } = useApi<{ user: any }>("/api/me");
  const u = data?.user;
  const zones = useMemo(() => {
    try {
      return (Intl as unknown as { supportedValuesOf(k: string): string[] }).supportedValuesOf("timeZone");
    } catch {
      return ["Asia/Karachi", "UTC"];
    }
  }, []);
  const [pw, setPw] = useState({ current: "", next: "", confirm: "" });
  const [delOpen, setDelOpen] = useState(false);
  const [delPw, setDelPw] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const save = async (body: Record<string, unknown>, msg = "Saved") => {
    setBusy("save");
    try {
      const r = await api<{ user: any }>("/api/me", { method: "PATCH", body });
      setData({ user: r.user });
      toast.success(msg);
      router.refresh();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const pause = async (paused: boolean) => {
    try {
      const r = await api<{ affected: number }>("/api/publishing", { body: { paused } });
      setData({ user: { ...u, publishingPaused: paused } });
      toast.success(paused ? `Publishing paused. ${r.affected} posts held.` : `Publishing resumed. ${r.affected} posts released.`);
      router.refresh();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  const changePw = async () => {
    if (pw.next !== pw.confirm) return toast.error("New passwords don't match");
    setBusy("pw");
    try {
      await api("/api/me/password", { body: { current: pw.current, next: pw.next } });
      setPw({ current: "", next: "", confirm: "" });
      toast.success("Password changed. Other devices were signed out.");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const del = async () => {
    setBusy("del");
    try {
      await api("/api/me", { method: "DELETE", body: { password: delPw } });
      window.location.href = "/";
    } catch (e) {
      toast.error((e as Error).message);
      setBusy(null);
    }
  };

  if (!u) return <PageHeader title="Settings" />;
  return (
    <div className="animate-fade-in">
      <PageHeader title="Settings" />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Profile">
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); void save({ name: f.get("name"), timezone: f.get("tz") }); }}>
            <Field label="Name" htmlFor="name"><Input id="name" name="name" defaultValue={u.name} maxLength={100} required /></Field>
            <Field label="Email" htmlFor="email" hint="Email changes aren't supported yet."><Input id="email" value={u.email} disabled /></Field>
            <Field label="Timezone" htmlFor="tz" hint="All dates and times you enter or see use this timezone. Schedules are stored in UTC, so changing it keeps posts at the same moment.">
              <Select id="tz" name="tz" defaultValue={u.timezone}>{zones.map((z) => <option key={z} value={z}>{z}</option>)}</Select>
            </Field>
            <Button type="submit" loading={busy === "save"}>Save profile</Button>
          </form>
        </Card>

        <Card title="Publishing">
          <div className="space-y-5">
            <Toggle label="Pause all publishing" description="Holds every scheduled post until you resume. Nothing is lost." checked={u.publishingPaused} onChange={pause} />
            <div>
              <p className="label">Approval mode</p>
              <div className="space-y-2 text-sm">
                <label className="flex items-start gap-2"><input type="radio" name="mode" className="mt-1" checked={u.approvalMode === "MANUAL"} onChange={() => save({ approvalMode: "MANUAL" }, "Manual approval on")} /><span><strong>Manual</strong>: review and approve each post individually.</span></label>
                <label className="flex items-start gap-2"><input type="radio" name="mode" className="mt-1" checked={u.approvalMode === "BATCH"} onChange={() => save({ approvalMode: "BATCH" }, "Batch approval on")} /><span><strong>Batch</strong>: review a schedule and approve many posts at once, e.g. a month of content.</span></label>
              </div>
            </div>
            <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); void save({ defaultDailyLimit: Number(f.get("d")), defaultWeeklyLimit: Number(f.get("w")), defaultMinInterval: Number(f.get("i")) }, "Default limits saved"); }}>
              <p className="label">Default limits per account</p>
              <div className="grid grid-cols-3 gap-2">
                <Field label={<span className="text-xs">Per day</span>} htmlFor="d"><Input id="d" name="d" type="number" min={1} max={50} defaultValue={u.defaultDailyLimit} /></Field>
                <Field label={<span className="text-xs">Per week</span>} htmlFor="w"><Input id="w" name="w" type="number" min={1} max={300} defaultValue={u.defaultWeeklyLimit} /></Field>
                <Field label={<span className="text-xs">Min. gap (min)</span>} htmlFor="i"><Input id="i" name="i" type="number" min={5} max={1440} defaultValue={u.defaultMinInterval} /></Field>
              </div>
              <p className="text-xs muted">Steady, moderate posting is safer for your accounts than bursts. Platform limits always apply on top of these.</p>
              <Button type="submit" variant="secondary">Save limits</Button>
            </form>
          </div>
        </Card>

        <Card title="Notifications">
          <Toggle label="Email me about important events" description="Failures, accounts that need reconnecting, posts waiting for approval and publish confirmations. In-app notifications are always on." checked={u.emailNotifications} onChange={(v) => save({ emailNotifications: v })} />
        </Card>

        <Card title="Password">
          <form className="space-y-3" onSubmit={(e) => (e.preventDefault(), changePw())}>
            <Field label="Current password" htmlFor="cur"><Input id="cur" type="password" autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} /></Field>
            <Field label="New password" htmlFor="new" hint="At least 10 characters with letters and numbers."><Input id="new" type="password" autoComplete="new-password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} /></Field>
            <Field label="Confirm new password" htmlFor="conf"><Input id="conf" type="password" autoComplete="new-password" value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} /></Field>
            <Button type="submit" variant="secondary" loading={busy === "pw"} disabled={!pw.current || !pw.next}>Change password</Button>
          </form>
        </Card>

        <Card title="Your data" className="lg:col-span-2">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-medium">Export</p>
              <p className="text-sm muted">Download your profile, videos' metadata, posts, AI suggestions and history as JSON. Tokens are never included.</p>
            </div>
            <a href="/api/me/export" download><Button variant="secondary">Download export</Button></a>
          </div>
          <div className="mt-6 flex flex-col gap-4 border-t border-slate-100 pt-6 dark:border-slate-800 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-medium text-rose-600">Delete account</p>
              <p className="text-sm muted">Permanently deletes your account, files and schedules, and revokes connected platforms where possible.</p>
            </div>
            <Button variant="danger" onClick={() => setDelOpen(true)}>Delete account</Button>
          </div>
        </Card>
      </div>
      <Modal open={delOpen} onClose={() => setDelOpen(false)} title="Delete your account?" footer={<><Button variant="secondary" onClick={() => setDelOpen(false)}>Cancel</Button><Button variant="danger" loading={busy === "del"} disabled={!delPw} onClick={del}>Delete permanently</Button></>}>
        <Alert tone="red">This can't be undone. Videos already published on social platforms stay there.</Alert>
        <div className="mt-4"><Field label="Confirm with your password" htmlFor="delpw"><Input id="delpw" type="password" value={delPw} onChange={(e) => setDelPw(e.target.value)} autoComplete="current-password" /></Field></div>
      </Modal>
    </div>
  );
}
