"use client";
import Link from "next/link";
import { api } from "@/components/api";
import { useApi } from "@/components/hooks";
import { Button, Card, EmptyState, PageHeader, cx } from "@/components/ui";
import { fmtRelative } from "@/components/format";
import * as I from "@/components/icons";

export default function NotificationsPage() {
  const { data, reload } = useApi<{ items: any[]; unread: number }>("/api/notifications");
  const markAll = async () => (await api("/api/notifications/read", { body: { all: true } }), reload());
  const markOne = (id: string) => api("/api/notifications/read", { body: { ids: [id] } }).then(reload).catch(() => {});
  return (
    <div className="animate-fade-in">
      <PageHeader title="Notifications" actions={data?.unread ? <Button variant="secondary" onClick={markAll}>Mark all read</Button> : null} />
      <Card padded={false}>
        {data && data.items.length === 0 ? <EmptyState icon={<I.IBell />} title="No notifications" /> : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {data?.items.map((n) => (
              <li key={n.id} className={cx("flex gap-3 px-5 py-4", !n.readAt && "bg-brand-50/50 dark:bg-brand-500/5")}>
                <span className={cx("mt-1.5 h-2 w-2 shrink-0 rounded-full", n.readAt ? "bg-transparent" : "bg-brand-500")} />
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{n.title}</p>
                  {n.body && <p className="mt-0.5 text-sm muted">{n.body}</p>}
                  <div className="mt-1 flex gap-3 text-xs">
                    <span className="muted">{fmtRelative(n.createdAt)}</span>
                    {n.link && <Link href={n.link} className="link" onClick={() => markOne(n.id)}>Open</Link>}
                    {!n.readAt && <button className="link" onClick={() => markOne(n.id)}>Mark read</button>}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
