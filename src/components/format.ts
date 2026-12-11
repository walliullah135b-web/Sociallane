import { DateTime } from "luxon";

export function fmtBytes(n: number) {
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(1)} GB`;
  if (n >= 1024 ** 2) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(n / 1024))} KB`;
}
export function fmtDuration(sec?: number | null) {
  if (sec == null) return "–";
  const s = Math.round(sec);
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, "0")}`;
}
export function fmtDateTime(iso: string | Date, tz: string, fmt = "d LLL yyyy, HH:mm") {
  return DateTime.fromJSDate(new Date(iso)).setZone(tz).toFormat(fmt);
}
export function fmtRelative(iso: string | Date) {
  return DateTime.fromJSDate(new Date(iso)).toRelative() ?? "";
}
export function localParts(iso: string | Date, tz: string) {
  const d = DateTime.fromJSDate(new Date(iso)).setZone(tz);
  return { date: d.toISODate()!, time: d.toFormat("HH:mm") };
}
