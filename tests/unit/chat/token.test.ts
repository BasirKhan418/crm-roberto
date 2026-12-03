/**
 * M06/B6 (T1, 01-TESTING-STRATEGY §4.4.6): magic-link tokens are 32 random bytes (43 base64url chars), stored as
 * SHA-256 hex only, shape-checked before any lookup; participant status (revoked wins, expiry exclusive); 90-day TTL.
 */
import { createHash } from "crypto";

import { describe, expect, it } from "vitest";

import {
  buildExternalUrl,
  EXTERNAL_TOKEN_BYTES,
  externalParticipantStatus,
  externalTokenExpiresAt,
  generateExternalToken,
  hashExternalToken,
  isExternalTokenShape,
} from "@/lib/chat/token";
import { EXTERNAL_TOKEN_TTL_DAYS } from "@/lib/media/constants";

describe("generateExternalToken", () => {
  it("returns 43 base64url characters decoding to 32 bytes", () => {
    const token = generateExternalToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(token, "base64url")).toHaveLength(EXTERNAL_TOKEN_BYTES);
    expect(EXTERNAL_TOKEN_BYTES).toBeGreaterThanOrEqual(32);
  });

  it("never repeats over 1,000 draws", () => {
    const tokens = new Set(Array.from({ length: 1000 }, () => generateExternalToken()));
    expect(tokens.size).toBe(1000);
  });
});

describe("hashExternalToken", () => {
  it("is the SHA-256 hex digest (same as the seed and lib/share/token.ts)", () => {
    const token = "alphaExternalActive".padEnd(43, "0");
    expect(hashExternalToken(token)).toBe(createHash("sha256").update(token).digest("hex"));
    expect(hashExternalToken(token)).toMatch(/^[a-f0-9]{64}$/);
  });

  it("differs for tokens that differ by one character", () => {
    expect(hashExternalToken("A".repeat(43))).not.toBe(hashExternalToken(`${"A".repeat(42)}B`));
  });

  it("never contains the raw token", () => {
    const token = generateExternalToken();
    expect(hashExternalToken(token)).not.toContain(token);
  });
});

describe("isExternalTokenShape", () => {
  it.each([
    ["a generated token", generateExternalToken(), true],
    ["42 characters", "A".repeat(42), false],
    ["44 characters", "A".repeat(44), false],
    ["a character outside base64url", `${"A".repeat(42)}+`, false],
    ["a Mongo operator string", '{"$gt":""}', false],
    ["a number", 42, false],
    ["null", null, false],
  ])("%s → %s", (_label, value, expected) => {
    expect(isExternalTokenShape(value)).toBe(expected);
  });
});

describe("externalTokenExpiresAt", () => {
  it("is exactly 90 days after now", () => {
    const now = new Date("2026-12-02T10:00:00.000Z");
    expect(externalTokenExpiresAt(now).toISOString()).toBe("2027-03-02T10:00:00.000Z");
    expect(EXTERNAL_TOKEN_TTL_DAYS).toBe(90);
  });

  it("defaults to the current time", () => {
    const before = Date.now();
    const value = externalTokenExpiresAt().getTime();
    expect(value - before).toBeGreaterThanOrEqual(90 * 86_400_000);
    expect(value - Date.now()).toBeLessThanOrEqual(90 * 86_400_000);
  });
});

describe("externalParticipantStatus", () => {
  const now = new Date("2026-12-02T10:00:00.000Z");
  it("active while not revoked and expiring later", () => {
    expect(externalParticipantStatus({ tokenExpiresAt: "2026-12-02T10:00:00.001Z", revokedAt: null }, now)).toBe("active");
  });
  it("expired at the exact expiry instant", () => {
    expect(externalParticipantStatus({ tokenExpiresAt: now }, now)).toBe("expired");
  });
  it("revoked wins over expired", () => {
    expect(externalParticipantStatus({ tokenExpiresAt: "2020-01-01T00:00:00.000Z", revokedAt: "2026-12-01T00:00:00.000Z" }, now)).toBe("revoked");
  });
  it("defaults now to the current time", () => {
    expect(externalParticipantStatus({ tokenExpiresAt: new Date(Date.now() + 60_000) })).toBe("active");
  });
});

describe("buildExternalUrl", () => {
  it("joins the base URL (trailing slashes removed) and the token", () => {
    expect(buildExternalUrl("https://app.roby.lu//", "T".repeat(43))).toBe(`https://app.roby.lu/external/${"T".repeat(43)}`);
  });
});
