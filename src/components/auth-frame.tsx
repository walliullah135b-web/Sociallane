import Link from "next/link";
import type { ReactNode } from "react";
import { ThemeToggle } from "./theme";

export function AuthFrame({ title, subtitle, children, footer }: { title: string; subtitle?: ReactNode; children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col">
      <header className="flex h-16 items-center justify-between px-5">
        <Link href="/" className="flex items-center gap-2 font-semibold"><img src="/icon.svg" alt="" className="h-7 w-7" />SocialLane</Link>
        <ThemeToggle />
      </header>
      <main className="flex flex-1 items-start justify-center px-4 pb-16 pt-6 sm:items-center sm:pt-0">
        <div className="w-full max-w-sm">
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          {subtitle && <p className="mt-1 text-sm muted">{subtitle}</p>}
          <div className="card mt-6 p-6">{children}</div>
          {footer && <div className="mt-4 text-center text-sm muted">{footer}</div>}
        </div>
      </main>
    </div>
  );
}
