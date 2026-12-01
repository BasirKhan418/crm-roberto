/** M04/pre: Secure flag of the session cookies (lib/auth-cookie.ts). */
import { describe, expect, it } from "vitest";

import { isLoopbackHost, secureCookieFor } from "@/lib/auth-cookie";

describe("secure session cookies", () => {
  it.each([["localhost"], ["localhost:3100"], ["127.0.0.1:3100"], ["[::1]:3100"], ["::1"], ["app.localhost"], ["LOCALHOST"]])("%s is loopback", (host) => {
    expect(isLoopbackHost(host)).toBe(true);
  });

  it.each([["roby.lu"], ["app.roby.lu:443"], ["127.0.0.2"], ["localhost.evil.com"], [""], [null], [undefined]])("%s is not loopback", (host) => {
    expect(isLoopbackHost(host)).toBe(false);
  });

  it("is Secure in production except on loopback, never outside production", () => {
    expect(secureCookieFor("app.roby.lu", "production")).toBe(true);
    expect(secureCookieFor(null, "production")).toBe(true);
    expect(secureCookieFor("localhost:3100", "production")).toBe(false);
    expect(secureCookieFor("app.roby.lu", "development")).toBe(false);
    expect(secureCookieFor("app.roby.lu", "test")).toBe(false);
  });
});
