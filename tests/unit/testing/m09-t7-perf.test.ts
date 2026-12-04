/**
 * M09/T7: the M09 perf budgets (tests/perf/budgets.json), their derivation from the M08 baseline
 * (tests/perf/baseline-m08.json) and the M09 perf ids (tests/perf/perf-ids.ts).
 */
import { readFileSync } from "fs";
import path from "path";

import { describe, expect, it } from "vitest";

import {
  PERF_M09,
  PERF_SUPER_ADMIN_EMAIL,
  PERF_SUPER_ADMIN_PASSWORD,
  perfM09CompanyIdHex,
  perfM09SubscriptionIdHex,
  perfM09UserIdHex,
  perfObjectIdHex,
  resolvePerfPath,
} from "@/tests/perf/perf-ids";
import { TEST_ADMIN_PASSWORD } from "@/tests/setup/factories";
import { subscriptionListQuerySchema } from "@/validators/admin-commercial.schema";

type Budget = { name: string; method: string; path: string; class: string; p95: number; p99: number; auth?: string; connections?: number; cycle?: unknown; uploads?: unknown };
type Result = { name: string; path: string; p95ms: number };

const read = <T>(file: string) => JSON.parse(readFileSync(path.join(process.cwd(), "tests/perf", file), "utf8")) as T;
const budgets = read<{ connections: number; routes: Budget[] }>("budgets.json");
const baseline = read<{ results: Result[] }>("baseline-m08.json");
const m09 = budgets.routes.filter((budget) => budget.name.startsWith("M09 "));

describe("M09/T7 budgets", () => {
  it("GET /api/admin/subscriptions (1,000+ companies): p95 ≤ 400 ms as the perf Super Admin, default and filtered", () => {
    const admin = m09.filter((budget) => budget.path.startsWith("/api/admin/subscriptions"));
    expect(admin).toHaveLength(2);
    for (const budget of admin) {
      expect(budget).toMatchObject({ method: "GET", p95: 400, auth: "admin" });
      expect(budget.p99).toBeGreaterThan(budget.p95);
      expect(budget.connections).toBeUndefined();
      // Every query key is one the strict route schema accepts (an unknown key would be a 400 = non-2xx FAIL).
      const query = Object.fromEntries(new URL(budget.path, "http://perf.test").searchParams.entries());
      expect(subscriptionListQuerySchema.safeParse(query).success, budget.path).toBe(true);
    }
  });

  it("/api/clients p95 ≤ the M08 baseline p95 × 1.10 (authorizeCompanyRoute overhead, M09 §7 T7)", () => {
    const m08 = baseline.results.find((result) => result.path === "/api/clients?page=1&limit=20");
    expect(m08?.p95ms).toBe(34.2);
    const budget = m09.find((entry) => entry.path === "/api/clients?page=1&limit=20");
    expect(budget).toBeDefined();
    expect(budget!.p95).toBe(Math.round(m08!.p95ms * 1.1 * 10) / 10);
    expect(budget!.p95).toBe(37.6);
    expect(budget!.auth).toBeUndefined();
  });

  it("auth: admin only on plain /api/admin routes; every M09 path needs no placeholder", () => {
    for (const budget of budgets.routes) {
      if (budget.auth === undefined) continue;
      expect(budget.auth, budget.name).toBe("admin");
      expect(budget.path.startsWith("/api/admin/"), budget.name).toBe(true);
      expect(budget.cycle ?? budget.uploads, budget.name).toBeUndefined();
    }
    for (const budget of m09) expect(resolvePerfPath(budget.path)).toBe(budget.path);
  });
});

describe("M09/T7 perf ids", () => {
  it("are distinct ObjectId hex strings that never collide with the seeded companies", () => {
    const ids = [
      ...Array.from({ length: PERF_M09.companies }, (_, i) => perfM09CompanyIdHex(i)),
      ...Array.from({ length: PERF_M09.companies }, (_, i) => perfM09SubscriptionIdHex(i)),
      ...Array.from({ length: PERF_M09.companies }, (_, i) => Array.from({ length: PERF_M09.maxUsersPerCompany }, (__, u) => perfM09UserIdHex(i, u))).flat(),
    ];
    for (const id of ids) expect(id).toMatch(/^[0-9a-f]{24}$/);
    expect(new Set(ids).size).toBe(ids.length);
    for (const seeded of ["company:perf", "company:alpha", "company:beta", "company:gamma"]) expect(ids).not.toContain(perfObjectIdHex(seeded));
  });

  it("the perf Super Admin logs in with the test admin password", () => {
    expect(PERF_SUPER_ADMIN_EMAIL).toBe("perf-superadmin@perf.test");
    expect(PERF_SUPER_ADMIN_PASSWORD).toBe(TEST_ADMIN_PASSWORD);
  });
});
