import { describe, expect, it } from "vitest";
import { evaluateSlots, type LimitPolicy, type Slot } from "@/lib/safety/limits";

const now = new Date("2026-06-01T00:00:00Z");
const pol = (o: Partial<LimitPolicy> = {}): LimitPolicy => ({ platform: "INSTAGRAM", dailyLimit: 3, weeklyLimit: 10, minIntervalMinutes: 120, ...o });
const at = (iso: string) => new Date(iso);
const slot = (id: string, iso: string, accountId = "a1", videoId = id): Slot => ({ id, accountId, videoId, at: at(iso) });

describe("publishing frequency rules", () => {
  it("blocks posts closer than the minimum interval on the same account", () => {
    const v = evaluateSlots([slot("c", "2026-06-02T10:30:00Z")], [slot("e", "2026-06-02T10:00:00Z")], new Map([["a1", pol()]]), "UTC", now);
    expect(v.get("c")!.errors.join()).toMatch(/within 120 minutes/);
  });
  it("allows the same time on different accounts", () => {
    const v = evaluateSlots([slot("c", "2026-06-02T10:00:00Z", "a2")], [slot("e", "2026-06-02T10:00:00Z", "a1")], new Map([["a1", pol()], ["a2", pol()]]), "UTC", now);
    expect(v.get("c")!.errors).toEqual([]);
  });
  it("enforces the daily limit using the user's local day", () => {
    const existing = [slot("e1", "2026-06-02T04:00:00Z"), slot("e2", "2026-06-02T08:00:00Z"), slot("e3", "2026-06-02T12:00:00Z")];
    // 20:00Z is 01:00 next day in Karachi → different local day → allowed; but same UTC day.
    const ok = evaluateSlots([slot("c", "2026-06-02T20:00:00Z")], existing, new Map([["a1", pol()]]), "Asia/Karachi", now);
    expect(ok.get("c")!.errors).toEqual([]);
    const blocked = evaluateSlots([slot("c", "2026-06-02T16:00:00Z")], existing, new Map([["a1", pol()]]), "Asia/Karachi", now);
    expect(blocked.get("c")!.errors.join()).toMatch(/Daily limit/);
  });
  it("enforces the weekly limit", () => {
    const existing = Array.from({ length: 4 }, (_, i) => slot(`e${i}`, `2026-06-0${2 + i}T10:00:00Z`));
    const v = evaluateSlots([slot("c", "2026-06-07T10:00:00Z")], existing, new Map([["a1", pol({ weeklyLimit: 4 })]]), "UTC", now);
    expect(v.get("c")!.errors.join()).toMatch(/Weekly limit/);
  });
  it("rejects times in the past", () => {
    const v = evaluateSlots([slot("c", "2026-05-31T23:00:00Z")], [], new Map([["a1", pol()]]), "UTC", now);
    expect(v.get("c")!.errors.join()).toMatch(/future/);
  });
  it("checks candidates against each other (bulk scheduling)", () => {
    const cands = [slot("c1", "2026-06-02T10:00:00Z"), slot("c2", "2026-06-02T10:05:00Z")];
    const v = evaluateSlots(cands, [], new Map([["a1", pol()]]), "UTC", now);
    expect(v.get("c1")!.errors.length + v.get("c2")!.errors.length).toBeGreaterThan(0);
  });
  it("warns when the same video goes to several accounts of one platform", () => {
    const v = evaluateSlots([slot("c", "2026-06-02T10:00:00Z", "a2", "vid")], [slot("e", "2026-06-02T11:00:00Z", "a1", "vid")], new Map([["a1", pol()], ["a2", pol()]]), "UTC", now);
    expect(v.get("c")!.warnings.join()).toMatch(/duplicate content/);
  });
  it("a month of daily posts at one per day passes", () => {
    const cands = Array.from({ length: 30 }, (_, i) => slot(`d${i}`, new Date(Date.UTC(2026, 5, 2 + i, 13, 0)).toISOString(), "a1", `v${i}`));
    const v = evaluateSlots(cands, [], new Map([["a1", pol({ dailyLimit: 1, weeklyLimit: 7 })]]), "Asia/Karachi", now);
    expect([...v.values()].flatMap((x) => x.errors)).toEqual([]);
  });
  it("respects the platform's own 24h ceiling regardless of user limits", () => {
    const existing = Array.from({ length: 15 }, (_, i) => slot(`e${i}`, new Date(Date.UTC(2026, 5, 2, i, 0)).toISOString()));
    const v = evaluateSlots([slot("c", "2026-06-02T15:30:00Z")], existing, new Map([["a1", pol({ platform: "TIKTOK", dailyLimit: 50, weeklyLimit: 300, minIntervalMinutes: 5 })]]), "UTC", now);
    expect(v.get("c")!.errors.join()).toMatch(/TIKTOK's limit of 15/);
  });
});
