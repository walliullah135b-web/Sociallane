"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { api } from "./api";
import { useApi } from "./hooks";
import { ThemeToggle } from "./theme";
import { ToastProvider } from "./toast";
import { cx } from "./ui";
import { fmtRelative } from "./format";
import * as I from "./icons";

export type ShellUser = { id: string; email: string; name: string | null; role: string; timezone: string; emailVerifiedAt: string | null; approvalMode: string; publishingPaused: boolean };

const NAV = [
  { href: "/dashboard", label: "Dashboard", icon: I.IHome },
  { href: "/upload", label: "Upload Videos", icon: I.IUpload },
  { href: "/library", label: "Content Library", icon: I.ILibrary },
  { href: "/ai", label: "AI Title Generator", icon: I.ISparkles },
  { href: "/calendar", label: "Publishing Calendar", icon: I.ICalendar },
  { href: "/scheduled", label: "Scheduled Posts", icon: I.IClock },
  { href: "/bulk", label: "Bulk Scheduler", icon: I.IStack },
  { href: "/queue", label: "Publishing Queue", icon: I.IQueue },
  { href: "/accounts", label: "Connected Accounts", icon: I.ILink },
  { href: "/analytics", label: "Analytics", icon: I.IChart },
  { href: "/settings", label: "Settings", icon: I.ISettings },
];

function Logo() {
  return (
    <Link href="/dashboard" className="flex items-center gap-2 font-semibold tracking-tight">
      <img src="/icon.svg" alt="" className="h-7 w-7" />
      <span>SocialLane</span>
    </Link>
  );
}

function NavList({ user, onNavigate }: { user: ShellUser; onNavigate?: () => void }) {
  const path = usePathname();
  const items = user.role === "ADMIN" ? [...NAV, { href: "/admin", label: "Admin", icon: I.IShield }] : NAV;
  return (
    <nav className="flex flex-col gap-0.5" aria-label="Main">
      {items.map(({ href, label, icon: Icon }) => {
        const active = path === href || path.startsWith(`${href}/`);
        return (
          <Link
            key={href}
            href={href}
            onClick={onNavigate}
            aria-current={active ? "page" : undefined}
            className={cx(
              "flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
              active ? "bg-brand-50 text-brand-700 dark:bg-brand-500/10 dark:text-brand-300" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100",
            )}
          >
            <Icon className="h-5 w-5 shrink-0" />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}

function NotificationsBell() {
  const { data, reload } = useApi<{ items: any[]; unread: number }>("/api/notifications", { pollMs: 60_000 });
  const [open, setOpen] = useState(false);
  const markAll = async () => {
    await api("/api/notifications/read", { body: { all: true } }).catch(() => {});
    void reload();
  };
  return (
    <div className="relative">
      <button onClick={() => setOpen((o) => !o)} className="relative rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800" aria-label={`Notifications${data?.unread ? `, ${data.unread} unread` : ""}`} aria-expanded={open}>
        <I.IBell />
        {Boolean(data?.unread) && <span className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-semibold text-white">{Math.min(99, data!.unread)}</span>}
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
          <div className="card absolute right-0 z-40 mt-2 w-[min(92vw,360px)] animate-fade-in overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2.5 dark:border-slate-800">
              <span className="text-sm font-semibold">Notifications</span>
              {Boolean(data?.unread) && <button onClick={markAll} className="link text-xs">Mark all read</button>}
            </div>
            <ul className="max-h-96 overflow-y-auto">
              {!data?.items.length && <li className="px-4 py-8 text-center text-sm muted">You're all caught up.</li>}
              {data?.items.slice(0, 15).map((n) => (
                <li key={n.id} className={cx("border-b border-slate-100 px-4 py-3 text-sm last:border-0 dark:border-slate-800", !n.readAt && "bg-brand-50/50 dark:bg-brand-500/5")}>
                  <Link href={n.link || "/notifications"} onClick={() => setOpen(false)} className="block">
                    <p className="font-medium">{n.title}</p>
                    {n.body && <p className="mt-0.5 line-clamp-2 muted">{n.body}</p>}
                    <p className="mt-1 text-xs muted">{fmtRelative(n.createdAt)}</p>
                  </Link>
                </li>
              ))}
            </ul>
            <Link href="/notifications" onClick={() => setOpen(false)} className="block border-t border-slate-100 px-4 py-2.5 text-center text-sm link dark:border-slate-800">View all</Link>
          </div>
        </>
      )}
    </div>
  );
}

export function AppShell({ user, children }: { user: ShellUser; children: ReactNode }) {
  const [drawer, setDrawer] = useState(false);
  const router = useRouter();
  const path = usePathname();
  useEffect(() => setDrawer(false), [path]);

  const logout = async () => {
    await api("/api/auth/logout", { method: "POST" }).catch(() => {});
    router.replace("/login");
    router.refresh();
  };

  const userBox = (
    <div className="border-t border-slate-200 p-3 dark:border-slate-800">
      <div className="flex items-center gap-3 px-2">
        <div className="flex h-8 w-8 items-center justify-center rounded-full bg-brand-100 text-sm font-semibold text-brand-700 dark:bg-brand-500/20 dark:text-brand-300">{(user.name || user.email)[0]?.toUpperCase()}</div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{user.name || user.email.split("@")[0]}</p>
          <p className="truncate text-xs muted">{user.email}</p>
        </div>
        <button onClick={logout} className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800" aria-label="Log out" title="Log out">
          <I.ILogout className="h-4 w-4" />
        </button>
      </div>
    </div>
  );

  return (
    <ToastProvider>
      <a href="#main" className="sr-only focus-visible:not-sr-only focus-visible:fixed focus-visible:left-2 focus-visible:top-2 focus-visible:z-50 focus-visible:rounded focus-visible:bg-white focus-visible:px-3 focus-visible:py-2 focus-visible:text-slate-900">Skip to content</a>
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 lg:flex">
        <div className="flex h-16 items-center px-5"><Logo /></div>
        <div className="flex-1 overflow-y-auto px-3 py-2"><NavList user={user} /></div>
        {userBox}
      </aside>

      {drawer && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
          <div className="absolute inset-0 bg-slate-900/50" onClick={() => setDrawer(false)} />
          <aside className="absolute inset-y-0 left-0 flex w-72 animate-fade-in flex-col bg-white dark:bg-slate-900">
            <div className="flex h-16 items-center justify-between px-5">
              <Logo />
              <button onClick={() => setDrawer(false)} className="rounded-md p-1.5" aria-label="Close menu"><I.IX /></button>
            </div>
            <div className="flex-1 overflow-y-auto px-3 py-2"><NavList user={user} onNavigate={() => setDrawer(false)} /></div>
            {userBox}
          </aside>
        </div>
      )}

      <div className="lg:pl-64">
        <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-slate-200 bg-white/80 px-4 backdrop-blur dark:border-slate-800 dark:bg-slate-950/80 sm:px-6">
          <button onClick={() => setDrawer(true)} className="rounded-md p-1.5 lg:hidden" aria-label="Open menu"><I.IMenu /></button>
          <div className="lg:hidden"><Logo /></div>
          <div className="flex-1" />
          {user.publishingPaused && (
            <Link href="/settings" className="hidden rounded-full bg-amber-100 px-3 py-1 text-xs font-medium text-amber-800 dark:bg-amber-500/15 dark:text-amber-300 sm:inline-flex">Publishing paused</Link>
          )}
          <Link href="/upload" className="hidden items-center gap-1.5 rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 sm:inline-flex">
            <I.IUpload className="h-4 w-4" /> Upload
          </Link>
          <ThemeToggle />
          <NotificationsBell />
        </header>
        <main id="main" className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:py-8">{children}</main>
      </div>
    </ToastProvider>
  );
}
