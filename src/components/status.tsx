import { Badge } from "./ui";

export type PostStatus = "DRAFT" | "AWAITING_APPROVAL" | "SCHEDULED" | "PROCESSING" | "PUBLISHING" | "PUBLISHED" | "FAILED" | "CANCELLED" | "PAUSED";

const MAP: Record<PostStatus, { label: string; tone: "slate" | "green" | "red" | "amber" | "blue" | "violet" | "brand" }> = {
  DRAFT: { label: "Draft", tone: "slate" },
  AWAITING_APPROVAL: { label: "Awaiting approval", tone: "amber" },
  SCHEDULED: { label: "Scheduled", tone: "brand" },
  PROCESSING: { label: "Processing", tone: "blue" },
  PUBLISHING: { label: "Publishing", tone: "blue" },
  PUBLISHED: { label: "Published", tone: "green" },
  FAILED: { label: "Failed", tone: "red" },
  CANCELLED: { label: "Cancelled", tone: "slate" },
  PAUSED: { label: "Paused", tone: "violet" },
};
export const STATUS_LIST = Object.keys(MAP) as PostStatus[];
export const statusLabel = (s: PostStatus) => MAP[s]?.label ?? s;

export function StatusBadge({ status }: { status: PostStatus }) {
  const m = MAP[status] ?? { label: status, tone: "slate" as const };
  return (
    <Badge tone={m.tone}>
      {(status === "PROCESSING" || status === "PUBLISHING") && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-current" />}
      {m.label}
    </Badge>
  );
}

const ACCOUNT: Record<string, { label: string; tone: "green" | "amber" | "red" | "violet" | "slate" }> = {
  ACTIVE: { label: "Active", tone: "green" },
  NEEDS_REAUTH: { label: "Reconnect needed", tone: "red" },
  PAUSED: { label: "Paused", tone: "violet" },
  DISCONNECTED: { label: "Disconnected", tone: "slate" },
};
export function AccountStatusBadge({ status }: { status: string }) {
  const m = ACCOUNT[status] ?? { label: status, tone: "slate" as const };
  return <Badge tone={m.tone}>{m.label}</Badge>;
}
