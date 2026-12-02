import { describe, expect, it } from "vitest";

import { bypassesCache, planningToday } from "@/lib/planning/http";
import { dispatcherNow } from "@/lib/reminders/http";
import { testOverrideEnv } from "@/lib/testing/test-routes";

describe("testOverrideEnv (M05-D39)", () => {
  it.each([
    [{ NODE_ENV: "test" }, "test"],
    [{ NODE_ENV: "production", ENABLE_TEST_ROUTES: "1" }, "test"],
    [{ ENABLE_TEST_ROUTES: "1" }, "test"],
    [{ NODE_ENV: "production" }, "production"],
    [{ NODE_ENV: "production", ENABLE_TEST_ROUTES: "0" }, "production"],
    [{ NODE_ENV: "production", ENABLE_TEST_ROUTES: "true" }, "production"],
    [{ NODE_ENV: "development" }, "development"],
    [{}, undefined],
  ])("%j → %s", (env, expected) => {
    expect(testOverrideEnv(env)).toBe(expected);
  });

  it("the overrides follow it: honoured for a test server env, ignored for production", () => {
    const now = new Date("2026-12-07T10:00:00.000Z");
    const testEnv = testOverrideEnv({ NODE_ENV: "production", ENABLE_TEST_ROUTES: "1" });
    const prodEnv = testOverrideEnv({ NODE_ENV: "production" });
    expect(planningToday("2044-03-08", now, testEnv)).toBe("2044-03-08");
    expect(planningToday("2044-03-08", now, prodEnv)).toBe("2026-12-07");
    expect(bypassesCache("1", testEnv)).toBe(true);
    expect(bypassesCache("1", prodEnv)).toBe(false);
    expect(dispatcherNow("2020-01-01T00:00:00.000Z", now, testEnv).toISOString()).toBe("2020-01-01T00:00:00.000Z");
    expect(dispatcherNow("2020-01-01T00:00:00.000Z", now, prodEnv)).toBe(now);
  });
});
