"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { api } from "./api";
import { Alert, Button, Field, Input } from "./ui";

function safeNext(next?: string | null) {
  return next && next.startsWith("/") && !next.startsWith("//") ? next : "/dashboard";
}

export function LoginForm({ next, notice }: { next?: string; notice?: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    try {
      await api("/api/auth/login", { body: { email: f.get("email"), password: f.get("password") } });
      router.replace(safeNext(next));
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      {notice && <Alert tone="green">{notice}</Alert>}
      {error && <Alert tone="red">{error}</Alert>}
      <Field label="Email" htmlFor="email"><Input id="email" name="email" type="email" autoComplete="email" required /></Field>
      <Field label={<span className="flex justify-between">Password <Link href="/forgot-password" className="link text-xs font-normal">Forgot?</Link></span>} htmlFor="password">
        <Input id="password" name="password" type="password" autoComplete="current-password" required />
      </Field>
      <Button type="submit" loading={busy} className="w-full">Log in</Button>
    </form>
  );
}

export function RegisterForm() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    if (f.get("password") !== f.get("confirm")) return setError("Passwords don't match");
    if (!f.get("terms")) return setError("Please accept the terms to continue");
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ user?: unknown }>("/api/auth/register", {
        body: { name: f.get("name"), email: f.get("email"), password: f.get("password"), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || undefined },
      });
      if (r.user) {
        router.replace("/dashboard");
        router.refresh();
      } else setDone(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  if (done) return <Alert tone="green" title="Check your email">If this address can be registered, we've sent a link to finish setting up your account.</Alert>;
  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      {error && <Alert tone="red">{error}</Alert>}
      <Field label="Name" htmlFor="name"><Input id="name" name="name" autoComplete="name" required maxLength={100} /></Field>
      <Field label="Email" htmlFor="email"><Input id="email" name="email" type="email" autoComplete="email" required /></Field>
      <Field label="Password" htmlFor="password" hint="At least 10 characters, with letters and numbers.">
        <Input id="password" name="password" type="password" autoComplete="new-password" required minLength={10} />
      </Field>
      <Field label="Confirm password" htmlFor="confirm"><Input id="confirm" name="confirm" type="password" autoComplete="new-password" required /></Field>
      <label className="flex items-start gap-2 text-sm muted">
        <input type="checkbox" name="terms" className="mt-0.5 h-4 w-4 rounded border-slate-300 text-brand-600" />
        <span>I agree to the <Link href="/terms" className="link">Terms</Link> and <Link href="/privacy" className="link">Privacy Policy</Link>.</span>
      </label>
      <Button type="submit" loading={busy} className="w-full">Create account</Button>
    </form>
  );
}

export function ForgotForm() {
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/api/auth/forgot", { body: { email: new FormData(e.currentTarget).get("email") } });
      setDone(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  if (done) return <Alert tone="green" title="Check your email">If an account exists for that address, a reset link is on its way. It expires in 1 hour.</Alert>;
  return (
    <form onSubmit={submit} className="space-y-4">
      {error && <Alert tone="red">{error}</Alert>}
      <Field label="Email" htmlFor="email"><Input id="email" name="email" type="email" autoComplete="email" required /></Field>
      <Button type="submit" loading={busy} className="w-full">Send reset link</Button>
    </form>
  );
}

export function ResetForm({ token }: { token: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    if (f.get("password") !== f.get("confirm")) return setError("Passwords don't match");
    setBusy(true);
    setError(null);
    try {
      await api("/api/auth/reset", { body: { token, password: f.get("password") } });
      router.replace("/login?reset=1");
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };
  if (!token) return <Alert tone="red">This reset link is missing its token. Request a new one.</Alert>;
  return (
    <form onSubmit={submit} className="space-y-4">
      {error && <Alert tone="red">{error}</Alert>}
      <Field label="New password" htmlFor="password" hint="At least 10 characters, with letters and numbers. All other sessions will be signed out.">
        <Input id="password" name="password" type="password" autoComplete="new-password" required minLength={10} />
      </Field>
      <Field label="Confirm new password" htmlFor="confirm"><Input id="confirm" name="confirm" type="password" autoComplete="new-password" required /></Field>
      <Button type="submit" loading={busy} className="w-full">Set new password</Button>
    </form>
  );
}
