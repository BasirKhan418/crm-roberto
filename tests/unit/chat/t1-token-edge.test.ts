/**
 * M06/T1: external magic-link tokens, edge cases beyond token.test.ts (B6): the published SHA-256 test vectors, UTF-8
 * hashing, the shape check against padding / whitespace / unicode / prototype-ish strings, token alphabet coverage,
 * and the participant status at the exact boundaries with Date and string inputs. A missing or invalid expiry is
 * EXPIRED (fail closed; before M06/T1 an Invalid Date compared false and the link counted as active).
 */
import { describe, expect, it } from "vitest";

import { buildExternalUrl, externalParticipantStatus, externalTokenExpiresAt, generateExternalToken, hashExternalToken, isExternalTokenShape } from "@/lib/chat/token";

describe("hashExternalToken", () => {
  it.each([
    ["", "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"],
    ["abc", "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"],
  ])("SHA-256 test vector %j", (input, digest) => {
    expect(hashExternalToken(input)).toBe(digest);
  });

  it("hashes UTF-8 (é is two bytes), is deterministic and always 64 lower-case hex characters", () => {
    expect(hashExternalToken("é")).toBe(hashExternalToken(Buffer.from([0xc3, 0xa9]).toString("utf8")));
    expect(hashExternalToken("é")).not.toBe(hashExternalToken("é"));
    const token = generateExternalToken();
    expect(hashExternalToken(token)).toBe(hashExternalToken(token));
    expect(hashExternalToken(token)).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("isExternalTokenShape", () => {
  it.each([
    ["base64 padding", `${"A".repeat(42)}=`],
    ["standard base64 '/'", `${"A".repeat(42)}/`],
    ["a trailing space", `${"A".repeat(42)} `],
    ["a leading newline", `\n${"A".repeat(42)}`],
    ["a unicode letter", `${"A".repeat(42)}é`],
    ["43 characters with an embedded NUL", `${"A".repeat(21)}\0${"A".repeat(21)}`],
    ["the 64-hex hash itself", "a".repeat(64)],
    ["__proto__ padded", "__proto__".padEnd(42, "_") + "."],
  ])("refuses %s", (_label, value) => {
    expect(isExternalTokenShape(value)).toBe(false);
  });

  it("accepts every character of the base64url alphabet", () => {
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    expect(isExternalTokenShape(alphabet.slice(0, 43))).toBe(true);
    expect(isExternalTokenShape(alphabet.slice(21, 64))).toBe(true);
  });

  it("refuses non-strings (objects, arrays, Buffers)", () => {
    for (const value of [{ length: 43 }, ["A".repeat(43)], Buffer.from("A".repeat(43)), undefined]) expect(isExternalTokenShape(value)).toBe(false);
  });

  it("generated tokens use the full alphabet over 2,000 draws (32 random bytes, no bias towards a subset)", () => {
    const seen = new Set<string>();
    for (let index = 0; index < 2000; index += 1) for (const char of generateExternalToken()) seen.add(char);
    expect(seen.size).toBe(64);
  });
});

describe("externalParticipantStatus at the boundaries", () => {
  const now = new Date("2026-12-03T10:00:00.000Z");

  it.each<[string, { tokenExpiresAt: Date | string; revokedAt?: Date | string | null }, string]>([
    ["1 ms after now (Date)", { tokenExpiresAt: new Date(now.getTime() + 1) }, "active"],
    ["1 ms after now (ISO string)", { tokenExpiresAt: "2026-12-03T10:00:00.001Z" }, "active"],
    ["exactly now", { tokenExpiresAt: "2026-12-03T10:00:00.000Z" }, "expired"],
    ["1 ms before now", { tokenExpiresAt: new Date(now.getTime() - 1) }, "expired"],
    ["an ISO string with an offset meaning the same instant", { tokenExpiresAt: "2026-12-03T11:00:00.000+01:00" }, "expired"],
    ["an invalid date string (fail closed)", { tokenExpiresAt: "not a date" }, "expired"],
    ["a missing expiry (fail closed)", { tokenExpiresAt: undefined as unknown as Date }, "expired"],
    ["a null expiry (epoch)", { tokenExpiresAt: null as unknown as Date }, "expired"],
    ["revoked but not expired", { tokenExpiresAt: "2027-01-01T00:00:00.000Z", revokedAt: new Date("2026-12-01T00:00:00.000Z") }, "revoked"],
    ["revoked with an invalid expiry", { tokenExpiresAt: "not a date", revokedAt: "2026-12-01T00:00:00.000Z" }, "revoked"],
    ["revokedAt null", { tokenExpiresAt: "2027-01-01T00:00:00.000Z", revokedAt: null }, "active"],
  ])("%s → %s", (_label, participant, status) => {
    expect(externalParticipantStatus(participant, now)).toBe(status);
  });

  it("a freshly issued token is active for 90 days and expired at the 90-day instant", () => {
    const expires = externalTokenExpiresAt(now);
    expect(externalParticipantStatus({ tokenExpiresAt: expires }, new Date(expires.getTime() - 1))).toBe("active");
    expect(externalParticipantStatus({ tokenExpiresAt: expires }, expires)).toBe("expired");
  });

  it("buildExternalUrl keeps a base without trailing slash and never encodes the (url-safe) token", () => {
    const token = generateExternalToken();
    expect(buildExternalUrl("https://app.roby.lu", token)).toBe(`https://app.roby.lu/external/${token}`);
    expect(new URL(buildExternalUrl("https://app.roby.lu/", token)).pathname).toBe(`/external/${token}`);
  });
});
