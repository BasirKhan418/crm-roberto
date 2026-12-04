/**
 * M10 security review (A07): POST /api/admin/login throttles FAILED attempts per IP + email (429 + Retry-After after
 * LOGIN_FAILURE_LIMIT failures), a correct password still works for another IP, and success is never counted.
 */
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { POST as adminLogin } from "@/app/api/admin/login/route";
import Admin from "@/db/models/Admin";
import { createI18nKey } from "@/lib/i18n/messages";
import { resetMemoryRateLimits } from "@/lib/rate-limit";
import { LOGIN_FAILURE_LIMIT } from "@/lib/security/login-throttle";
import { makeAdmin, TEST_ADMIN_PASSWORD } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

const cookieJar = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: async () => ({
    set: (name: string, value: string) => cookieJar.set(name, value),
    get: (name: string) => (cookieJar.has(name) ? { value: cookieJar.get(name) } : undefined),
    delete: (name: string) => cookieJar.delete(name),
  }),
  headers: async () => new Headers({ host: "localhost:3000" }),
}));

const EMAIL = "throttle.admin@roby.test";

function login(password: string, ip: string) {
  return adminLogin(
    new NextRequest("http://localhost/api/admin/login", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": ip },
      body: JSON.stringify({ email: EMAIL, password }),
    })
  );
}

beforeAll(async () => {
  await startMongo();
  await Admin.init();
  process.env.JWT_SECRET ||= "test-jwt-secret";
}, 120_000);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  resetMemoryRateLimits();
  cookieJar.clear();
  await makeAdmin({ email: EMAIL });
});

describe("POST /api/admin/login failure throttle", () => {
  it("answers 401 for the first failures, then 429 with Retry-After, even with the right password, for that IP + email", async () => {
    for (let i = 0; i < LOGIN_FAILURE_LIMIT; i += 1) expect((await login("wrong-password", "10.0.0.1")).status).toBe(401);
    const blocked = await login(TEST_ADMIN_PASSWORD, "10.0.0.1");
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await blocked.json()).message).toBe(createI18nKey("releaseSecurity.errors.tooManyLoginAttempts"));
    // Another IP is not affected.
    expect((await login(TEST_ADMIN_PASSWORD, "10.0.0.2")).status).toBe(200);
  });

  it("never counts successful sign-ins", async () => {
    for (let i = 0; i < LOGIN_FAILURE_LIMIT + 5; i += 1) expect((await login(TEST_ADMIN_PASSWORD, "10.0.0.3")).status).toBe(200);
  });
});
