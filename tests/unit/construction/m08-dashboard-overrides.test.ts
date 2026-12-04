/**
 * M08/T4 (agent A): the test-only overrides of GET /api/construction/dashboard and the query parser's handling of
 * prototype keys.
 *  - asOf is accepted only when testOverrideEnv() === "test" (test routes enabled); in production it is an unknown key.
 *  - x-no-cache bypasses the cache only on test servers and only with the exact value "1".
 *  - `__proto__`, `constructor`, `toString`, `hasOwnProperty` in the query string are unknown keys (400), never a
 *    silent no-op or a prototype write.
 */
import { describe, expect, it } from "vitest";

import { createI18nKey } from "@/lib/i18n/messages";
import { bypassesCache } from "@/lib/planning/http";
import { testOverrideEnv } from "@/lib/testing/test-routes";
import { parseConstructionDashboardQuery } from "@/validators/construction-dashboard.schema";

const unknownParam = createI18nKey("construction.errors.unknownParam");
const parse = (query: string, allowAsOf = false) => parseConstructionDashboardQuery(new URLSearchParams(query), { allowAsOf });

describe("asOf / x-no-cache follow testOverrideEnv()", () => {
  it.each([
    [{ NODE_ENV: "production" }, "production"],
    [{ NODE_ENV: "production", ENABLE_TEST_ROUTES: "0" }, "production"],
    [{ NODE_ENV: "development" }, "development"],
    [{ NODE_ENV: "production", ENABLE_TEST_ROUTES: "1" }, "test"],
    [{ NODE_ENV: "test" }, "test"],
  ])("%j → %s", (env, expected) => {
    expect(testOverrideEnv(env)).toBe(expected);
  });

  it("asOf is an unknown key unless the route allows it", () => {
    const allowAsOf = testOverrideEnv({ NODE_ENV: "production" }) === "test";
    const result = parse("asOf=2026-12-15T12:00:00.000Z", allowAsOf);
    expect(result.success).toBe(false);
    expect(result.success ? null : result.error.issues[0].message).toBe(unknownParam);
    const onTest = parse("asOf=2026-12-15T12:00:00.000Z", testOverrideEnv({ NODE_ENV: "production", ENABLE_TEST_ROUTES: "1" }) === "test");
    expect(onTest.success && onTest.data.asOf?.toISOString()).toBe("2026-12-15T12:00:00.000Z");
  });

  it("x-no-cache: only '1' on a test server", () => {
    expect(bypassesCache("1", "test")).toBe(true);
    for (const env of ["production", "development"]) expect(bypassesCache("1", env)).toBe(false);
    for (const header of [null, "", "0", "true", "yes", " 1"]) expect(bypassesCache(header, "test")).toBe(false);
  });
});

describe("prototype keys in the query string", () => {
  it.each(["__proto__=1", "__proto__[isAdmin]=1", "constructor=1", "constructor[prototype][x]=1", "toString=1", "hasOwnProperty=1", "valueOf=1"])(
    "%s → unknownParam, Object.prototype untouched",
    (query) => {
      const result = parse(query);
      expect(result.success).toBe(false);
      expect(result.success ? null : result.error.issues[0].message).toBe(unknownParam);
      expect(({} as Record<string, unknown>).isAdmin).toBeUndefined();
      expect(Object.prototype.hasOwnProperty.call(Object.prototype, "x")).toBe(false);
    }
  );

  it("legitimate keys still parse (repeated keys still rejected)", () => {
    const ok = parse("status=planned&limit=5&search=Kirch");
    expect(ok.success && ok.data).toMatchObject({ status: ["planned"], limit: 5, search: "Kirch" });
    expect(parse("limit=5&limit=6").success).toBe(false);
  });
});
