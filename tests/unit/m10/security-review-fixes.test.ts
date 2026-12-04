/**
 * M10 security review fixes (docs/milestones/security-review-m10.md): constant-time secret comparison (A08), the
 * failed-login throttle key and window (A07), cron secret validation, and the baseline security headers (A05).
 */
import { afterEach, describe, expect, it } from "vitest";

import nextConfig from "@/next.config";
import { consumeRateLimit, peekRateLimit, resetMemoryRateLimits } from "@/lib/rate-limit";
import { isCronSecretValid } from "@/lib/reminders/http";
import { safeEqualSecret } from "@/lib/security/secret-compare";
import { isLoginThrottled, LOGIN_FAILURE_LIMIT, loginThrottleKey, recordLoginFailure } from "@/lib/security/login-throttle";

const originalCron = process.env.CRON_SECRET;
afterEach(() => {
  resetMemoryRateLimits();
  if (originalCron === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = originalCron;
});

describe("safeEqualSecret", () => {
  it.each([
    ["s3cret", "s3cret", true],
    ["s3cret", "s3creT", false],
    ["s3cre", "s3cret", false],
    ["", "s3cret", false],
    [null, "s3cret", false],
    [undefined, "s3cret", false],
    ["", "", false],
    ["anything", "", false],
    ["anything", null, false],
  ])("(%j, %j) → %s", (provided, expected, result) => {
    expect(safeEqualSecret(provided as string | null | undefined, expected as string | null | undefined)).toBe(result);
  });
});

describe("isCronSecretValid", () => {
  it("accepts the x-cron-secret header and a Bearer token, refuses wrong / missing / unset secrets", () => {
    process.env.CRON_SECRET = "cron-123";
    expect(isCronSecretValid(new Headers({ "x-cron-secret": "cron-123" }))).toBe(true);
    expect(isCronSecretValid(new Headers({ authorization: "Bearer cron-123" }))).toBe(true);
    expect(isCronSecretValid(new Headers({ authorization: "Bearer cron-1234" }))).toBe(false);
    expect(isCronSecretValid(new Headers())).toBe(false);
    delete process.env.CRON_SECRET;
    expect(isCronSecretValid(new Headers({ "x-cron-secret": "" }))).toBe(false);
  });
});

describe("login throttle", () => {
  it("keys by portal, IP and normalised email", () => {
    expect(loginThrottleKey("admin", "1.2.3.4", " Admin@Roby.LU ")).toBe("login-fail:admin:1.2.3.4:admin@roby.lu");
    expect(loginThrottleKey("admin", null, "a@b.c")).toBe("login-fail:admin:unknown:a@b.c");
  });

  it("blocks after LOGIN_FAILURE_LIMIT failures for the same IP + email only", async () => {
    for (let i = 0; i < LOGIN_FAILURE_LIMIT - 1; i += 1) await recordLoginFailure("admin", "9.9.9.9", "x@y.z");
    expect((await isLoginThrottled("admin", "9.9.9.9", "x@y.z")).blocked).toBe(false);
    await recordLoginFailure("admin", "9.9.9.9", "x@y.z");
    const blocked = await isLoginThrottled("admin", "9.9.9.9", "x@y.z");
    expect(blocked.blocked).toBe(true);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
    expect((await isLoginThrottled("admin", "9.9.9.8", "x@y.z")).blocked).toBe(false);
    expect((await isLoginThrottled("admin", "9.9.9.9", "other@y.z")).blocked).toBe(false);
  });

  it("peekRateLimit never counts a hit and reads an expired window as empty", async () => {
    expect(await peekRateLimit({ key: "k" })).toEqual({ count: 0, retryAfterSeconds: 0 });
    await consumeRateLimit({ key: "k", limit: 5, windowSeconds: 60, now: 1_000 });
    expect((await peekRateLimit({ key: "k", now: 2_000 })).count).toBe(1);
    expect((await peekRateLimit({ key: "k", now: 2_000 })).count).toBe(1);
    expect(await peekRateLimit({ key: "k", now: 1_000 + 61_000 })).toEqual({ count: 0, retryAfterSeconds: 0 });
  });
});

describe("security headers (next.config.ts)", () => {
  it("sends nosniff, referrer policy and same-origin framing on every path, and keeps the service worker rule", async () => {
    const rules = await nextConfig.headers!();
    const all = rules.find((rule) => rule.source === "/:path*");
    expect(all).toBeDefined();
    const map = Object.fromEntries(all!.headers.map((header) => [header.key, header.value]));
    expect(map["X-Content-Type-Options"]).toBe("nosniff");
    expect(map["Referrer-Policy"]).toBe("strict-origin-when-cross-origin");
    expect(map["X-Frame-Options"]).toBe("SAMEORIGIN");
    expect(map["Content-Security-Policy"]).toBe("frame-ancestors 'self'");
    expect(rules.some((rule) => rule.source === "/sw.js")).toBe(true);
  });
});
