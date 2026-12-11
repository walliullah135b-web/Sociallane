import { describe, expect, it } from "vitest";
import { formatInTz, isValidTimezone, localDateKey, localToUtc } from "@/lib/time";

describe("timezone conversion", () => {
  it("converts Asia/Karachi (UTC+5, no DST) wall time to UTC", () => {
    expect(localToUtc("2026-01-15", "18:30", "Asia/Karachi").toISOString()).toBe("2026-01-15T13:30:00.000Z");
    expect(localToUtc("2026-07-15", "00:15", "Asia/Karachi").toISOString()).toBe("2026-07-14T19:15:00.000Z");
  });
  it("handles DST zones correctly on both sides of the change", () => {
    expect(localToUtc("2026-03-07", "09:00", "America/New_York").toISOString()).toBe("2026-03-07T14:00:00.000Z"); // EST
    expect(localToUtc("2026-03-09", "09:00", "America/New_York").toISOString()).toBe("2026-03-09T13:00:00.000Z"); // EDT
    expect(localToUtc("2026-10-26", "09:00", "Europe/London").toISOString()).toBe("2026-10-26T09:00:00.000Z"); // GMT
  });
  it("formats UTC instants back into the user's zone", () => {
    const d = new Date("2026-01-15T13:30:00Z");
    expect(formatInTz(d, "Asia/Karachi")).toBe("2026-01-15 18:30");
    expect(formatInTz(d, "America/Los_Angeles")).toBe("2026-01-15 05:30");
    expect(localDateKey(new Date("2026-01-15T20:00:00Z"), "Asia/Karachi")).toBe("2026-01-16");
  });
  it("round-trips across many zones", () => {
    for (const tz of ["Asia/Karachi", "UTC", "Asia/Kolkata", "Australia/Sydney", "America/Sao_Paulo", "Pacific/Auckland"]) {
      expect(formatInTz(localToUtc("2026-05-20", "07:45", tz), tz)).toBe("2026-05-20 07:45");
    }
  });
  it("validates timezone names", () => {
    expect(isValidTimezone("Asia/Karachi")).toBe(true);
    expect(isValidTimezone("Mars/Base")).toBe(false);
    expect(() => localToUtc("2026-02-30", "10:00", "UTC")).toThrow();
  });
});
