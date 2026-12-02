/**
 * M06/B5 (T1): the media draft token (HMAC-SHA256 over company + project + storage key + declared file + expiry):
 * round trip, binding to company / project / key, tampering, malformed input, expiry (≤ 300 s), secret read lazily.
 */
import { afterEach, describe, expect, it } from "vitest";

import { signMediaDraftToken, verifyMediaDraftToken } from "@/lib/media/draft-token";

const base = {
  companyId: "64b000000000000000000001",
  projectId: "64b000000000000000000002",
  storageKey: "companies/64b000000000000000000001/media/64b000000000000000000002/0b9c1f9e-1d2a-4c3b-8d4e-5f6a7b8c9d0e/original.jpg",
  kind: "photo" as const,
  mimeType: "image/jpeg",
  fileName: "Façade.jpg",
};
const expected = { companyId: base.companyId, projectId: base.projectId, storageKey: base.storageKey };
const now = new Date("2026-12-02T10:00:00.000Z");
const originalSecret = process.env.JWT_SECRET;

afterEach(() => {
  process.env.JWT_SECRET = originalSecret;
});

describe("media draft token", () => {
  it("round trip: the payload carries the declared file and a 300 s expiry", () => {
    const token = signMediaDraftToken(base, now);
    expect(token).toMatch(/^[A-Za-z0-9_-]+\.[a-f0-9]{64}$/);
    expect(verifyMediaDraftToken(token, expected, now)).toEqual({ ...base, exp: Math.floor(now.getTime() / 1000) + 300 });
  });

  it("is bound to the company, the project and the storage key", () => {
    const token = signMediaDraftToken(base, now);
    expect(verifyMediaDraftToken(token, { ...expected, companyId: "64b0000000000000000000ff" }, now)).toBeNull();
    expect(verifyMediaDraftToken(token, { ...expected, projectId: "64b0000000000000000000ff" }, now)).toBeNull();
    expect(verifyMediaDraftToken(token, { ...expected, storageKey: base.storageKey.replace("original.jpg", "original.png") }, now)).toBeNull();
  });

  it("expires after 300 s (valid at the last second)", () => {
    const token = signMediaDraftToken(base, now);
    expect(verifyMediaDraftToken(token, expected, new Date(now.getTime() + 300_000))).not.toBeNull();
    expect(verifyMediaDraftToken(token, expected, new Date(now.getTime() + 301_000))).toBeNull();
  });

  it("rejects tampered payloads, foreign signatures and malformed input without throwing", () => {
    const token = signMediaDraftToken(base, now);
    const [payload, signature] = token.split(".");
    const forged = Buffer.from(JSON.stringify({ ...base, kind: "video", exp: 9_999_999_999 })).toString("base64url");
    for (const value of [
      `${forged}.${signature}`,
      `${payload}.${"0".repeat(64)}`,
      `${payload}.${signature.slice(0, 63)}`,
      `${payload}.${signature}.x`,
      `${payload}`,
      `.${signature}`,
      "",
      null,
      undefined,
      `${Buffer.from("not json").toString("base64url")}.${signature}`,
      `${payload}+.${signature}`,
    ]) {
      expect(verifyMediaDraftToken(value as string, expected, now), String(value)).toBeNull();
    }
  });

  it("reads JWT_SECRET at call time: a token signed with another secret is refused", () => {
    process.env.JWT_SECRET = "secret-one";
    const token = signMediaDraftToken(base, now);
    expect(verifyMediaDraftToken(token, expected, now)).not.toBeNull();
    process.env.JWT_SECRET = "secret-two";
    expect(verifyMediaDraftToken(token, expected, now)).toBeNull();
    delete process.env.JWT_SECRET;
    expect(() => signMediaDraftToken(base, now)).toThrow("JWT_SECRET is not configured");
  });
});
