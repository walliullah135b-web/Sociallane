import { DateTime, IANAZone } from "luxon";

export const DEFAULT_TZ = "Asia/Karachi";

export function isValidTimezone(tz: string): boolean {
  return IANAZone.isValidZone(tz);
}

/** Convert a wall-clock date ("2026-01-31") + time ("18:30") in `tz` to a UTC Date. */
export function localToUtc(date: string, time: string, tz: string): Date {
  const dt = DateTime.fromISO(`${date}T${time}`, { zone: tz });
  if (!dt.isValid) throw new Error(`Invalid date/time: ${date} ${time} (${dt.invalidExplanation})`);
  return dt.toUTC().toJSDate();
}

/** Format a UTC instant in the user's timezone. */
export function formatInTz(d: Date | string, tz: string, fmt = "yyyy-LL-dd HH:mm"): string {
  const dt = typeof d === "string" ? DateTime.fromISO(d) : DateTime.fromJSDate(d);
  return dt.setZone(tz).toFormat(fmt);
}

export function startOfDayUtc(d: Date, tz: string): Date {
  return DateTime.fromJSDate(d).setZone(tz).startOf("day").toUTC().toJSDate();
}

export function localDateKey(d: Date, tz: string): string {
  return DateTime.fromJSDate(d).setZone(tz).toISODate()!;
}

export function isoWeekKey(d: Date, tz: string): string {
  const dt = DateTime.fromJSDate(d).setZone(tz);
  return `${dt.weekYear}-W${dt.weekNumber}`;
}
