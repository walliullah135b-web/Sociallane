import { describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret, pkcePair, sha256 } from "@/lib/crypto";
import { createHash } from "node:crypto";

describe("token encryption (AES-256-GCM)", () => {
  it("round-trips and never stores plaintext", () => {
    const enc = encryptSecret("ya29.secret-token");
    expect(enc).not.toContain("secret-token");
    expect(enc.startsWith("v1.")).toBe(true);
    expect(decryptSecret(enc)).toBe("ya29.secret-token");
  });
  it("uses a fresh IV every time", () => {
    expect(encryptSecret("same")).not.toBe(encryptSecret("same"));
  });
  it("detects tampering", () => {
    const enc = encryptSecret("token");
    const parts = enc.split(".");
    const ct = Buffer.from(parts[3], "base64url");
    ct[0] ^= 1;
    parts[3] = ct.toString("base64url");
    expect(() => decryptSecret(parts.join("."))).toThrow();
    expect(() => decryptSecret("garbage")).toThrow();
  });
  it("PKCE challenge is S256 of the verifier", () => {
    const { verifier, challenge } = pkcePair();
    expect(verifier.length).toBeGreaterThanOrEqual(43);
    expect(challenge).toBe(createHash("sha256").update(verifier).digest("base64url"));
    expect(sha256("a")).toHaveLength(64);
  });
});
