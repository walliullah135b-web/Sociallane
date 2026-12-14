import { describe, expect, it } from "vitest";
import { oauthStateValid } from "@/lib/auth/oauth-state";

const rec = { platform: "YOUTUBE" as const, userId: "u1", expiresAt: new Date(Date.now() + 60_000) };

describe("OAuth callback state", () => {
  it("server: requires the same signed-in user", () => {
    expect(oauthStateValid(rec, { platform: "YOUTUBE", sessionUserId: "u1", desktop: false })).toBe(true);
    expect(oauthStateValid(rec, { platform: "YOUTUBE", sessionUserId: "u2", desktop: false })).toBe(false);
    expect(oauthStateValid(rec, { platform: "YOUTUBE", sessionUserId: null, desktop: false })).toBe(false);
  });
  it("desktop: accepts the state alone from a browser without a session", () => {
    expect(oauthStateValid(rec, { platform: "YOUTUBE", sessionUserId: null, desktop: true })).toBe(true);
    expect(oauthStateValid(rec, { platform: "YOUTUBE", sessionUserId: "u2", desktop: true })).toBe(false);
  });
  it("always rejects unknown, expired or cross-platform state", () => {
    for (const desktop of [true, false]) {
      expect(oauthStateValid(null, { platform: "YOUTUBE", sessionUserId: "u1", desktop })).toBe(false);
      expect(oauthStateValid({ ...rec, expiresAt: new Date(Date.now() - 1) }, { platform: "YOUTUBE", sessionUserId: "u1", desktop })).toBe(false);
      expect(oauthStateValid(rec, { platform: "TIKTOK", sessionUserId: "u1", desktop })).toBe(false);
    }
  });
});
