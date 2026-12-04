/**
 * M08/T4 (agent A, Wave 2): security of GET /api/construction/dashboard (M08 §8 T4, 01-TESTING-STRATEGY §4.4).
 *  - registration: the only M08 API route is classified "company", has no [param], exports GET only, and its handler
 *    goes through authorizeCompanyRoute({ constructionDashboard, view, feature construction }) and never reads
 *    companyId from the request; the test-only overrides (asOf, x-no-cache) follow testOverrideEnv() === "test".
 *  - tenant matrix: an administrator filtering by ANOTHER company's supervisorId / clientId gets 200 with zeros and
 *    no foreign name or id anywhere in the JSON (Alpha ↔ Delta, both with construction ON); Beta (construction OFF)
 *    → 403 before any lookup, Gamma (suspended) → 403; a cached answer of one company is never served to another.
 *  - money: recursive key scan of technician, standard_user and read_only-without-projectFinancials responses (role
 *    matrix override on Delta's read_only, restored by the spec) over several filter combinations: no 💶 key, a
 *    money sort → 403; the cache never serves a money answer to a caller without financials.
 *  - mass params / injection: operator objects, `$where`, prototype keys, companyId, repeated keys → 400; regex
 *    specials in `search` are matched literally (200, nothing matched, never a 500).
 * Delta Chantiers (M08-D11) is read only here, except the read_only role-matrix row, restored in a finally block.
 */
import { readFileSync } from "fs";
import path from "path";

import { expect, test, type APIRequestContext } from "@playwright/test";

import type { M08GoldenIds } from "../../scripts/seed-m08-golden";
import { cookieFor } from "../setup/auth";
import { alpha, as, beta, expectStatus, gamma, send } from "../api/helpers";
import { keysOf } from "../api/m07/b34-fixtures";
import { ROUTE_CLASSIFICATION } from "./route-classification";
import { ROUTES } from "./route-manifest";

const G = (JSON.parse(readFileSync(path.join(process.cwd(), "tests", ".seed-ids.json"), "utf8")) as { m08: M08GoldenIds }).m08;
const BASE = "/api/construction/dashboard";
const ASOF = encodeURIComponent(G.asOf);
const golden = (query = "") => `${BASE}?period=year&year=2026&asOf=${ASOF}${query}`;
const delta = (key: keyof M08GoldenIds["users"]) => {
  const user = G.users[key];
  return { cookie: cookieFor({ id: user.id, name: user.name, email: user.email, role: user.role, companyId: G.company.id }) };
};
const i18n = (key: string) => `__i18n__:construction.errors.${key}`;

/** Every 💶 key of the contract (lib/construction/dashboard-types.ts DASHBOARD_MONEY_KEYS + the containers). */
const MONEY_KEYS = [
  "money",
  "monthly",
  "contractualHT",
  "completedHT",
  "invoicedHT",
  "invoicedTTC",
  "invoicedInPeriodHT",
  "paymentsReceivedTTC",
  "paymentsReceivedToDateTTC",
  "outstandingTTC",
  "completedNotInvoicedHT",
  "remainingToInvoiceOnContractHT",
  "marginIndicator",
];
const COST_KEY = /price|cost|amount|total(?!Pages)|ttc|ht$/i;

const DELTA_STRINGS = [
  G.company.id,
  G.company.name,
  ...Object.values(G.users).flatMap((user) => [user.id, user.name, user.email]),
  ...Object.values(G.clients),
  // Ids, plus the names no other seeded company uses: project / PO numbers follow per-company counters, and Alpha's
  // seed has its own "… Résidence Les Tilleuls" projects (scripts/seed-test.ts), so P1's name is not a leak marker.
  ...Object.values(G.projects).map((project) => project.id),
  G.projects.p2.name,
  G.projects.p3.name,
  ...Object.values(G.workItems),
  ...Object.values(G.invoices),
  G.requirement,
  G.purchaseOrder.id,
];
const ALPHA_STRINGS = [
  alpha.id,
  alpha.name,
  ...Object.values(alpha.users).flatMap((user) => [user.id, user.name, user.email]),
  ...alpha.clients,
  ...Object.values(alpha.projects as Record<string, string>),
];

type Json = Record<string, unknown> & {
  filters: Record<string, unknown>;
  kpis: { projects: Record<string, number>; team: Record<string, number>; money?: Record<string, number> };
  projects: { items: Array<Record<string, unknown>>; pagination: { total: number } };
  alerts: { delays: unknown[]; materials: Array<Record<string, unknown>> };
  charts: { monthly?: Array<Record<string, unknown>>; statusBreakdown: Array<{ count: number }>; progressDistribution: Array<{ count: number }> };
  cached: boolean;
};

async function get(request: APIRequestContext, url: string, headers: Record<string, string>, extra: Record<string, string> = {}): Promise<Json> {
  const response = await send(request, "GET", url, { ...headers, ...extra });
  const text = await response.text();
  expect(response.status(), `${url}: ${text}`).toBe(200);
  return JSON.parse(text) as Json;
}

/** The JSON without the caller's own filter echo (the echo repeats the ids the caller sent). */
function withoutEcho(body: Json): string {
  const { filters: _filters, ...rest } = body;
  void _filters;
  return JSON.stringify(rest);
}

function expectNoneOf(text: string, strings: string[], context: string) {
  for (const value of strings) expect(text.includes(value), `${context}: leaked "${value}"`).toBe(false);
}

function expectNoMoney(body: unknown, context: string) {
  const keys = keysOf(body);
  for (const key of MONEY_KEYS) expect(keys.has(key), `${context}: money key ${key}`).toBe(false);
  const materials = (body as Json).alerts.materials;
  for (const alert of materials) expect(Object.keys(alert).filter((key) => COST_KEY.test(key)), `${context}: cost field in a material alert`).toEqual([]);
}

function expectZeros(body: Json, context: string) {
  expect(body.projects.items, context).toEqual([]);
  expect(body.projects.pagination.total, context).toBe(0);
  expect(Object.values(body.kpis.projects).every((value) => value === 0), context).toBe(true);
  expect(Object.values(body.kpis.team).every((value) => value === 0), context).toBe(true);
  if (body.kpis.money) expect(Object.values(body.kpis.money).every((value) => value === 0), `${context}: money ${JSON.stringify(body.kpis.money)}`).toBe(true);
  expect(body.alerts, context).toEqual({ delays: [], materials: [] });
  expect(body.charts.statusBreakdown.every((row) => row.count === 0), context).toBe(true);
  expect(body.charts.progressDistribution.every((row) => row.count === 0), context).toBe(true);
  for (const month of body.charts.monthly ?? []) {
    expect([month.completedHT, month.invoicedHT, month.paymentsTTC], context).toEqual([0, 0, 0]);
  }
}

/** A query no other spec uses, so the first call of each caller is a cache miss (different upcomingDays / threshold). */
const freshQuery = () => `&upcomingDays=${31 + Math.floor(Math.random() * 59)}&behindThresholdPts=${11 + Math.floor(Math.random() * 39)}`;

test.describe("registration", () => {
  test("the M08 route is classified company, GET only, no id param", () => {
    const m08 = ROUTES.filter((route) => route.url.startsWith("/api/construction"));
    expect(m08.map((route) => route.url)).toEqual([BASE]);
    expect([...m08[0].methods]).toEqual(["GET"]);
    expect(ROUTE_CLASSIFICATION[BASE]).toBe("company");
    expect(BASE.includes("[")).toBe(false);
  });

  test("handler: authorizeCompanyRoute(constructionDashboard, view, construction) first; no companyId from the request; overrides only on test servers", () => {
    const source = readFileSync(path.join(process.cwd(), "app", "api", "construction", "dashboard", "route.ts"), "utf8");
    const handler = source.slice(source.indexOf("export async function GET"));
    expect(handler).toMatch(/authorizeCompanyRoute\(\{\s*moduleKey:\s*"constructionDashboard",\s*action:\s*"view",\s*feature:\s*"construction"\s*\}\)/);
    expect(handler.indexOf("authorizeCompanyRoute(")).toBeLessThan(handler.indexOf("parseConstructionDashboardQuery("));
    expect(handler).toContain("allowAsOf: testOverrideEnv() === \"test\"");
    expect(handler).toMatch(/bypassesCache\(request\.headers\.get\("x-no-cache"\)\)/);
    // The company and the user come from the session only.
    expect(handler).not.toMatch(/searchParams\.get\("companyId"\)|body\.companyId|headers\.get\("x-company/);
    expect(handler).toContain("auth.companyId");
    expect(source.match(/^export\s+(async\s+)?(function|const)\s+(\w+)/gm)?.map((line) => line.split(/\s+/).pop())).toEqual(["GET"]);
    const http = readFileSync(path.join(process.cwd(), "lib", "planning", "http.ts"), "utf8");
    expect(http).toMatch(/return env === "test" && header === "1";/);
  });
});

test.describe("tenant matrix", () => {
  test("Alpha administrator filtering by Delta's supervisors / clients: 200, zeros, no Delta name or id", async ({ request }) => {
    const cases = [
      `&supervisorId=${G.users.s1.id}`,
      `&supervisorId=${G.users.s2.id}&status=all`,
      `&clientId=${G.clients.c1}`,
      `&clientId=${G.clients.c2}&status=all`,
      `&supervisorId=${G.users.s1.id}&clientId=${G.clients.c1}&status=all`,
      `&search=${encodeURIComponent(G.projects.p3.name)}&status=all`,
      `&search=${encodeURIComponent(G.projects.p2.number)}&status=all`,
    ];
    for (const query of cases) {
      const body = await get(request, golden(query), as(alpha));
      expectZeros(body, `alpha ${query}`);
      expectNoneOf(withoutEcho(body), DELTA_STRINGS, `alpha ${query}`);
    }
  });

  test("Delta administrator filtering by Alpha's supervisors / clients: 200, zeros, no Alpha name or id", async ({ request }) => {
    const cases = [
      `&supervisorId=${alpha.users.manager!.id}&status=all`,
      `&supervisorId=${alpha.users.administrator!.id}`,
      ...alpha.clients.map((clientId) => `&clientId=${clientId}&status=all`),
    ];
    for (const query of cases) {
      const body = await get(request, golden(query), delta("administrator"));
      expectZeros(body, `delta ${query}`);
      expectNoneOf(withoutEcho(body), ALPHA_STRINGS, `delta ${query}`);
    }
  });

  test("unfiltered answers never contain the other company's records", async ({ request }) => {
    const deltaAll = await get(request, golden("&status=all&limit=100"), delta("administrator"));
    expect(deltaAll.projects.items.map((item) => item.projectId).sort()).toEqual(Object.values(G.projects).map((project) => project.id).sort());
    expectNoneOf(JSON.stringify(deltaAll), ALPHA_STRINGS, "delta status=all");

    const alphaAll = await get(request, golden("&status=all&limit=100"), as(alpha));
    expectNoneOf(JSON.stringify(alphaAll), DELTA_STRINGS, "alpha status=all");
  });

  test("a cached answer of one company is never served to another (same URL, company in the cache key)", async ({ request }) => {
    const url = golden(`&status=all${freshQuery()}`);
    const first = await get(request, url, delta("administrator"));
    const again = await get(request, url, delta("administrator"));
    expect([first.cached, again.cached]).toEqual([false, true]);
    const other = await get(request, url, as(alpha));
    expect(other.cached).toBe(false);
    expectNoneOf(JSON.stringify(other), DELTA_STRINGS, "alpha on a URL Delta cached");
  });

  test("Beta (construction OFF) → 403 before any lookup, whatever the filter; Gamma (suspended) → 403; no foreign data", async ({ request }) => {
    for (const query of ["", `&supervisorId=${G.users.s1.id}`, `&clientId=${alpha.clients[0]}`, "&foo=1", "&status=bogus"]) {
      const response = await send(request, "GET", golden(query), as(beta));
      const text = await response.text();
      expect(response.status(), `beta ${query}: ${text}`).toBe(403);
      expect(JSON.parse(text).message).toBe("Feature disabled");
      expectNoneOf(text, [...DELTA_STRINGS, ...ALPHA_STRINGS], `beta ${query}`);
    }
    for (const query of ["", `&supervisorId=${G.users.s1.id}`]) {
      const response = await send(request, "GET", golden(query), as(gamma));
      const text = await response.text();
      expect(response.status(), `gamma ${query}: ${text}`).toBe(403);
      expectNoneOf(text, [...DELTA_STRINGS, ...ALPHA_STRINGS], `gamma ${query}`);
    }
    await expectStatus(await send(request, "GET", BASE), 401);
  });
});

test.describe("money is never sent without projectFinancials", () => {
  const urls = [
    golden(),
    golden("&status=all"),
    `${BASE}?period=month&year=2026&month=12&asOf=${ASOF}`,
    golden("&sort=name&order=desc"),
    golden("&schedule=delayed"),
    golden("&page=2&limit=1"),
    golden(`&supervisorId=${G.users.s1.id}`),
    golden("&sort=progressPct"),
  ];

  test("technician E1 and standard_user: no 💶 key anywhere (recursive), only their own projects, money sorts → 403", async ({ request }) => {
    for (const role of ["e1", "standard_user"] as const) {
      for (const url of urls) {
        const body = await get(request, url, delta(role));
        expectNoMoney(body, `${role} ${url}`);
        if (role === "e1") {
          expect(body.projects.items.every((item) => item.projectId === G.projects.p1.id), url).toBe(true);
          expectNoneOf(JSON.stringify(body), [G.projects.p2.id, G.projects.p2.name, G.projects.p3.id, G.projects.p3.name, G.requirement, G.purchaseOrder.id], `e1 ${url}`);
        }
      }
      for (const sort of ["contractualHT", "completedNotInvoicedHT"]) {
        await expectStatus(await send(request, "GET", golden(`&sort=${sort}`), delta(role)), 403, i18n("moneySortForbidden"));
      }
    }
  });

  test.describe.serial("read_only with projectFinancials removed (role matrix override, restored)", () => {
    test("money present by default; absent with the override (even on a URL cached with money); back after restoring", async ({ request }) => {
      const url = golden(`&status=all${freshQuery()}`);
      const before = await get(request, url, delta("read_only"));
      expect(before.kpis.money, "read_only has projectFinancials:view by default").toBeDefined();
      // M08-D20: the golden read_only money check lives here (moved from the api spec) so only this serial test touches
      // Delta's read_only row; default statuses → P1 + P2, contract 21,000.00 € HT.
      const golden0 = await get(request, golden(), delta("read_only"));
      expect(golden0.kpis.money?.contractualHT).toBe(2_100_000);
      expect(golden0.projects.items).toHaveLength(2);
      expect((await get(request, url, delta("read_only"))).cached).toBe(true);

      const admin = delta("administrator");
      const matrix = await send(request, "GET", "/api/settings/role-matrix?role=read_only", admin);
      expect(matrix.status(), await matrix.text()).toBe(200);
      const rows = (await matrix.json()).rows as Array<{ moduleKey: string; permissions: Record<string, boolean> }>;
      const original = rows.find((row) => row.moduleKey === "projectFinancials");
      expect(original?.permissions.canView).toBe(true);
      const put = (permissions: Record<string, boolean>) => send(request, "PUT", "/api/settings/role-matrix", admin, { role: "read_only", rows: [{ moduleKey: "projectFinancials", permissions }] });

      try {
        const removed = await put({ ...original!.permissions, canView: false });
        expect(removed.status(), await removed.text()).toBe(200);

        const stale = await get(request, url, delta("read_only"));
        expect(stale.cached, "the money answer cached above must not be served").toBe(false);
        expectNoMoney(stale, "read_only (override) on a URL cached with money");
        for (const other of urls) expectNoMoney(await get(request, other, delta("read_only")), `read_only (override) ${other}`);
        await expectStatus(await send(request, "GET", golden("&sort=contractualHT"), delta("read_only")), 403, i18n("moneySortForbidden"));
        // Operational numbers are identical to the administrator's (read_only is not field staff: every project).
        const adminView = await get(request, golden("&status=all"), admin);
        const readOnlyView = await get(request, golden("&status=all"), delta("read_only"));
        expect({ projects: readOnlyView.kpis.projects, team: readOnlyView.kpis.team }).toEqual({ projects: adminView.kpis.projects, team: adminView.kpis.team });
        expect(readOnlyView.projects.pagination.total).toBe(adminView.projects.pagination.total);
      } finally {
        const restored = await put(original!.permissions);
        expect(restored.status(), await restored.text()).toBe(200);
      }
      const after = await get(request, url, delta("read_only"));
      expect(after.kpis.money).toEqual(before.kpis.money);
    });
  });

  test("the cache never serves the administrator's money answer to field staff on the same URL", async ({ request }) => {
    const url = golden(`&status=all${freshQuery()}`);
    const admin = await get(request, url, delta("administrator"));
    expect(admin.kpis.money).toBeDefined();
    for (const role of ["e1", "standard_user"] as const) {
      const body = await get(request, url, delta(role));
      expect(body.cached, role).toBe(false);
      expectNoMoney(body, `${role} after the administrator cached ${url}`);
    }
  });
});

test.describe("mass params and injection", () => {
  const admin = () => delta("administrator");

  test("operator objects, $where, prototype keys, companyId / userId, repeated keys → 400 (unknown or invalid), never 500", async ({ request }) => {
    const unknown = [
      "search[$gt]=",
      "search[$regex]=.*",
      "$where=sleep(1000)",
      "supervisorId[$ne]=x",
      "clientId[$exists]=true",
      "status[$in]=planned",
      `companyId=${alpha.id}`,
      `userId=${G.users.e1.id}`,
      "__proto__[isAdmin]=1",
      "constructor[prototype][x]=1",
      "includeFinancials=true",
      "role=administrator",
      "cached=true",
      "schedule[$ne]=x",
      "toString=1",
    ];
    const answers: string[] = [];
    for (const query of unknown) {
      const response = await send(request, "GET", `${golden()}&${query}`, admin());
      answers.push(`${query} → ${response.status()} ${response.status() === 400 ? (await response.json()).message : ""}`);
    }
    expect(answers).toEqual(unknown.map((query) => `${query} → 400 ${i18n("unknownParam")}`));
    // A bare `__proto__` key is dropped before the handler on the Next.js server (observed: 200 with the default
    // filters); the parser itself rejects it (m08-dashboard-overrides.test.ts). Either way it is never applied.
    const proto = await send(request, "GET", `${golden()}&__proto__=1`, admin());
    const defaults = await get(request, golden(), admin());
    expect([200, 400]).toContain(proto.status());
    if (proto.status() === 200) expect((await proto.json()).filters).toEqual(defaults.filters);
    else expect((await proto.json()).message).toBe(i18n("unknownParam"));

    const invalid: Array<[string, string]> = [
      [`supervisorId=${encodeURIComponent('{"$ne":null}')}`, "invalidId"],
      [`clientId=${encodeURIComponent('{"$gt":""}')}`, "invalidId"],
      ["status=planned,$ne", "invalidStatus"],
      [`status=${encodeURIComponent('{"$ne":"cancelled"}')}`, "invalidStatus"],
      ["status=planned&status=on_hold", "invalidStatus"],
      ["sort=__proto__", "invalidSort"],
      ["sort=constructor", "invalidSort"],
      ["order=-1", "invalidOrder"],
      ["limit=10;drop", "invalidLimit"],
      ["limit=1e3", "invalidLimit"],
      ["page=-1", "invalidPage"],
      [`search=${"x".repeat(101)}`, "invalidSearch"],
      ["schedule=x", "invalidSchedule"],
      ["asOf=" + encodeURIComponent('{"$gt":""}'), "invalidAsOf"],
    ];
    const invalidAnswers: string[] = [];
    for (const [query] of invalid) {
      const response = await send(request, "GET", `${golden()}&${query}`, admin());
      invalidAnswers.push(`${query} → ${response.status()} ${response.status() === 400 ? (await response.json()).message : ""}`);
    }
    expect(invalidAnswers).toEqual(invalid.map(([query, key]) => `${query} → 400 ${i18n(key)}`));
  });

  test("regex specials and operator-looking text in search are matched literally (200, nothing matched); a real term still matches", async ({ request }) => {
    const control = await get(request, golden(`&status=all&search=${encodeURIComponent("Kirchberg")}`), admin());
    expect(control.projects.items.map((item) => item.projectId)).toEqual([G.projects.p2.id]);
    const literal = await get(request, golden(`&status=all&search=${encodeURIComponent("Bureau.Kirchberg")}`), admin());
    expect(literal.projects.pagination.total, "a dot must not act as a wildcard").toBe(0);

    for (const term of ['{"$gt":""}', ".*", "^", "$", "(", "[", "\\", "*", "+", "?", "|", ".", "a{1000000}", "(a+)+$", "'; return true; //", "$where"]) {
      const body = await get(request, golden(`&status=all&search=${encodeURIComponent(term)}`), admin());
      expect(body.projects.pagination.total, `search ${term}`).toBe(0);
      expect(body.projects.items, `search ${term}`).toEqual([]);
    }
  });
});

test.describe("test-only overrides on the test server", () => {
  test("asOf is honoured and keyed by its minute; x-no-cache: 1 bypasses the cache, any other value does not", async ({ request }) => {
    const query = `&status=all${freshQuery()}`;
    const first = await get(request, golden(query), delta("administrator"));
    expect(first.asOf).toBe(G.asOf);
    const otherDay = await get(request, `${BASE}?period=year&year=2026&asOf=${encodeURIComponent("2026-12-16T12:00:00.000Z")}${query}`, delta("administrator"));
    expect([otherDay.asOf, otherDay.cached]).toEqual(["2026-12-16T12:00:00.000Z", false]);

    expect((await get(request, golden(query), delta("administrator"))).cached).toBe(true);
    expect((await get(request, golden(query), delta("administrator"), { "x-no-cache": "1" })).cached).toBe(false);
    for (const value of ["0", "true", "yes"]) {
      expect((await get(request, golden(query), delta("administrator"), { "x-no-cache": value })).cached, `x-no-cache: ${value}`).toBe(true);
    }
  });
});
