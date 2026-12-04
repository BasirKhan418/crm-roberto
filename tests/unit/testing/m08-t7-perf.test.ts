/**
 * M08/T7: the construction-dashboard perf budgets (tests/perf/budgets.json), the seed ids (tests/perf/perf-ids.ts)
 * and the route JS measurement helpers (tests/perf/route-js.ts).
 */
import { readFileSync } from "fs";
import path from "path";

import { describe, expect, it } from "vitest";

import {
  PERF_M08,
  perfM08PaymentIdHex,
  perfM08PurchaseOrderIdHex,
  perfM08PurchaseOrderLineIdHex,
  perfM08RequirementIdHex,
  perfM08WorkItemIdHex,
  perfObjectIdHex,
  resolvePerfPath,
} from "@/tests/perf/perf-ids";
import { crmShellRoutes, routeJsSize, sharedChunks, type RouteBundleStat } from "@/tests/perf/route-js";

describe("M08/T7 perf ids", () => {
  it("are distinct ObjectId hex strings that never collide with the M07 work items", () => {
    const ids = [
      ...Array.from({ length: 300 }, (_, i) =>
        Array.from({ length: PERF_M08.extraWorkItemsPerProject }, (__, j) => perfM08WorkItemIdHex(i, PERF_M08.firstExtraWorkItem + j))
      ).flat(),
      ...Array.from({ length: PERF_M08.requirements }, (_, r) => perfM08RequirementIdHex(r)),
      ...Array.from({ length: PERF_M08.purchaseOrders }, (_, k) => perfM08PurchaseOrderIdHex(k)),
      ...Array.from({ length: PERF_M08.purchaseOrders }, (_, k) => perfM08PurchaseOrderLineIdHex(k)),
      perfM08PaymentIdHex("project:0"),
      perfM08PaymentIdHex("standard:0"),
    ];
    for (const id of ids) expect(id).toMatch(/^[0-9a-f]{24}$/);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).not.toContain(perfObjectIdHex("work-item:perf:m07:0:60"));
    // 60 M07 items + 7 per project over the 300 perf projects = 20,100 (≈ 67 per project, M08 §8 T7).
    expect(300 * (PERF_M08.firstExtraWorkItem + PERF_M08.extraWorkItemsPerProject)).toBe(20_100);
  });
});

describe("M08/T7 budgets", () => {
  type Budget = { name: string; method: string; path: string; class: string; p95: number; p99: number; connections?: number; headers?: Record<string, string> };
  type Page = { name: string; path: string; device: string; cpuThrottlingRate: number; readySelector: string; lcpMs: number; cls: number; maxLongTaskMs: number };
  const budgets = JSON.parse(readFileSync(path.join(process.cwd(), "tests/perf/budgets.json"), "utf8")) as { connections: number; routes: Budget[]; pages: Page[] };
  const m08 = budgets.routes.filter((budget) => budget.name.startsWith("M08 "));

  it("measures the dashboard cold (x-no-cache, p95 ≤ 800 ms, a few connections) and cached (p95 ≤ 150 ms)", () => {
    expect(m08).toHaveLength(2);
    const cold = m08.find((budget) => budget.headers?.["x-no-cache"] === "1")!;
    const cached = m08.find((budget) => !budget.headers)!;
    expect(cold).toMatchObject({ method: "GET", path: "/api/construction/dashboard", p95: 800 });
    expect(cold.connections).toBeLessThan(budgets.connections);
    expect(cached).toMatchObject({ method: "GET", path: "/api/construction/dashboard", p95: 150 });
    expect(cached.connections).toBeUndefined();
    for (const budget of m08) {
      expect(budget.p99, budget.name).toBeGreaterThan(budget.p95);
      expect(resolvePerfPath(budget.path)).toBe(budget.path);
    }
  });

  it("checks /construction LCP < 2.5 s with the same mobile emulation and CPU throttling as the other pages", () => {
    const page = budgets.pages.find((entry) => entry.path === "/construction")!;
    expect(page).toMatchObject({ device: "Pixel 7", cpuThrottlingRate: 4, lcpMs: 2500, cls: 0.1 });
    expect(page.readySelector).toBe("[data-testid^='cd-project-row-']");
    for (const other of budgets.pages) expect([other.device, other.cpuThrottlingRate]).toEqual([page.device, page.cpuThrottlingRate]);
  });
});

describe("M08/T7 route JS size", () => {
  const stats: RouteBundleStat[] = [
    { route: "/login", firstLoadChunkPaths: ["runtime.js", "layout.js"] },
    { route: "/clients", firstLoadChunkPaths: ["runtime.js", "layout.js", "shell.js", "clients.js"] },
    { route: "/construction", firstLoadChunkPaths: ["runtime.js", "layout.js", "shell.js", "dashboard.js", "dashboard.js"] },
  ];
  const pages: Record<string, string> = {
    "/clients": "import CrmShell from '@/components/crm-shell';",
    "/construction": 'import CrmShell from "@/components/crm-shell";',
    "/login": "export default function Login() {}",
  };
  const sizes: Record<string, number> = { "runtime.js": 100, "layout.js": 20, "shell.js": 80, "clients.js": 7, "dashboard.js": 50 };

  it("the shell is what every CRM-shell page loads; the route's own JS is the rest, each chunk counted once", () => {
    const shellRoutes = crmShellRoutes(stats, (route) => pages[route] ?? null);
    expect(shellRoutes.map((stat) => stat.route)).toEqual(["/clients", "/construction"]);
    expect([...sharedChunks(shellRoutes)].sort()).toEqual(["layout.js", "runtime.js", "shell.js"]);
    expect(routeJsSize(stats, "/construction", shellRoutes, (chunk) => sizes[chunk])).toEqual({
      route: "/construction",
      totalGzipBytes: 250,
      shellGzipBytes: 200,
      ownGzipBytes: 50,
      ownChunks: 1,
      totalChunks: 4,
      shellRoutes: 2,
    });
  });

  it("refuses an unknown route or a build without any CRM-shell page", () => {
    expect(() => routeJsSize(stats, "/nope", stats, () => 1)).toThrow(/not in route-bundle-stats/);
    expect(() => routeJsSize(stats, "/construction", [], () => 1)).toThrow(/crm-shell/);
    expect(sharedChunks([])).toEqual(new Set());
  });
});
