"use client";
import { useState } from "react";
import { api } from "./api";
import { Button, Card } from "./ui";

export function VerifyGate({ email }: { email: string }) {
  const [state, setState] = useState<"idle" | "sent" | "error">("idle");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const resend = async () => {
    setBusy(true);
    try {
      await api("/api/auth/resend-verification", { method: "POST" });
      setState("sent");
    } catch (e) {
      setState("error");
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mx-auto max-w-lg py-10">
      <Card>
        <h1 className="text-xl font-semibold">Verify your email</h1>
        <p className="mt-2 text-sm muted">
          We sent a verification link to <strong className="text-slate-900 dark:text-slate-100">{email}</strong>. Open it to start uploading and scheduling. The link expires in 24 hours.
        </p>
        <div className="mt-5 flex items-center gap-3">
          <Button onClick={resend} loading={busy} variant="secondary">Resend email</Button>
          {state === "sent" && <span className="text-sm text-emerald-600">Sent. Check your inbox and spam folder.</span>}
          {state === "error" && <span className="text-sm text-rose-600">{msg}</span>}
        </div>
      </Card>
    </div>
  );
}
