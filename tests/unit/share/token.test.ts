/**
 * M03/B5: share tokens are 32 random bytes in base64url (43 characters), only their SHA-256 is stored, and the
 * link status rules (revoked > expired > exhausted > active).
 */
import { describe, expect, it } from "vitest";

import { buildShareUrl, generateShareToken, hashShareToken, isShareTokenShape, SHARE_TOKEN_PATTERN, shareLinkStatus } from "@/lib/share/token";

describe("share tokens", () => {
  it("are 43 base64url characters (32 random bytes) and never repeat", () => {
    const tokens = Array.from({ length: 200 }, () => generateShareToken());
    for (const token of tokens) {
      expect(token).toMatch(SHARE_TOKEN_PATTERN);
      expect(token.length).toBeGreaterThanOrEqual(43);
      expect(Buffer.from(token, "base64url")).toHaveLength(32);
    }
    expect(new Set(tokens).size).toBe(tokens.length);
  });

  it("are stored as a SHA-256 hex digest that does not contain the token", () => {
    const token = generateShareToken();
    const hash = hashShareToken(token);
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
    expect(hash).not.toContain(token);
    expect(hashShareToken(token)).toBe(hash);
    // Change the last character to a different one (a fixed "A" equals the token 1 time in 64).
    const changed = `${token.slice(0, -1)}${token.endsWith("A") ? "B" : "A"}`;
    expect(hashShareToken(changed)).not.toBe(hash);
  });

  it.each([
    ["A".repeat(43), true],
    ["A".repeat(42), false],
    ["A".repeat(44), false],
    [`${"A".repeat(42)}=`, false],
    [`${"A".repeat(42)}/`, false],
    ["{\"$gt\":\"\"}", false],
    [null, false],
    [43, false],
  ])("isShareTokenShape(%j) = %s", (value, expected) => {
    expect(isShareTokenShape(value)).toBe(expected);
  });

  it("builds /share/<token> URLs without double slashes", () => {
    expect(buildShareUrl("https://app.roby.lu/", "abc")).toBe("https://app.roby.lu/share/abc");
    expect(buildShareUrl("http://localhost:3100", "abc")).toBe("http://localhost:3100/share/abc");
  });
});

describe("shareLinkStatus", () => {
  const now = new Date("2026-12-01T12:00:00.000Z");
  const future = new Date("2026-12-02T12:00:00.000Z");
  const past = new Date("2026-12-01T11:59:59.000Z");

  it.each([
    [{ expiresAt: future }, "active"],
    [{ expiresAt: future, maxDownloads: null, downloadCount: 99 }, "active"],
    [{ expiresAt: future, maxDownloads: 5, downloadCount: 4 }, "active"],
    [{ expiresAt: future, maxDownloads: 5, downloadCount: 5 }, "exhausted"],
    [{ expiresAt: now }, "expired"],
    [{ expiresAt: past, maxDownloads: 1, downloadCount: 1 }, "expired"],
    [{ expiresAt: future, revokedAt: past }, "revoked"],
    [{ expiresAt: past, revokedAt: past }, "revoked"],
  ] as const)("%j → %s", (link, expected) => {
    expect(shareLinkStatus(link, now)).toBe(expected);
  });
});
