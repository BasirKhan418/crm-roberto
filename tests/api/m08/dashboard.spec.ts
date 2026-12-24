/**
 * M08/B3 (T3): GET /api/construction/dashboard contract.
 *  - 401 / 403 (feature off on Beta, secretary without constructionDashboard:view) / 400 for every invalid filter.
 *  - Golden numbers of M08 §5 (integer cents) on the seeded "Delta Chantiers" company (M08-D11, read only: this spec
 *    never mutates a Delta record), asOf = 2026-12-15T12:00:00Z (test-only override, M08-D5): default, status=all,
 *    supervisorId=S2, December period, manager S1 (money allowed; read_only: security spec, M08-D20).
 *  - Field staff (technician E1, standard_user): only their projects, NO money key anywhere (recursive scan), a money
 *    sort → 403.
 *  - Cache: cached=true on the second identical call; after a progress POST (M07 API) on the spec's OWN Alpha draft
 *    project (created and deleted here) the next call is fresh with the new completed value.
 * Sessions: the same token the login route mints (tests/setup/auth.ts cookieFor) for the Delta users.
 */
import { readFileSync } from "fs";
import path from "path";

import { expect, test } from "@playwright/test";
import { z } from "zod";

import type { M08GoldenIds } from "../../../scripts/seed-m08-golden";
import { cookieFor } from "../../setup/auth";
import { alpha, as, beta, expectStatus, expectValidationError, send } from "../helpers";
import { createOwnProject, deleteOwnProject, keysOf, type OwnProject } from "../m07/b34-fixtures";

const G = (JSON.parse(readFileSync(path.join(process.cwd(), "tests", ".seed-ids.json"), "utf8")) as { m08: M08GoldenIds }).m08;
const ASOF = G.asOf;
const BASE = "/api/construction/dashboard";
const golden = (query = "") => `${BASE}?period=year&year=2026&asOf=${encodeURIComponent(ASOF)}${query}`;
const delta = (key: keyof M08GoldenIds["users"]) => {
  const user = G.users[key];
  return { cookie: cookieFor({ id: user.id, name: user.name, email: user.email, role: user.role, companyId: G.company.id }) };
};
const cents = (euros: number) => Math.round(euros * 100);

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
  "closedOutstandingTTC",
  "completedNotInvoicedHT",
  "remainingToInvoiceOnContractHT",
  "marginIndicator",
];

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const money = z.number().int();
const row = z
  .object({
    projectId: z.string(),
    number: z.string(),
    name: z.string(),
    clientName: z.string().nullable(),
    supervisor: z.object({ id: z.string(), name: z.string() }).strict().nullable(),
    status: z.enum(["draft", "planned", "in_progress", "on_hold", "completed", "cancelled"]),
    startDate: day.nullable(),
    endDate: day.nullable(),
    progressPct: z.number(),
    expectedPct: z.number().nullable(),
    scheduleStatus: z.enum(["on_track", "behind", "overdue"]),
    teamCount: z.number().int(),
    absentCount: z.number().int(),
    alertsCount: z.number().int(),
    href: z.string(),
    contractualHT: money.optional(),
    completedHT: money.optional(),
    invoicedHT: money.optional(),
    completedNotInvoicedHT: money.optional(),
  })
  .strict();
const responseSchema = z
  .object({
    success: z.literal(true),
    asOf: z.string().datetime(),
    filters: z
      .object({
        period: z.object({ kind: z.enum(["month", "quarter", "year", "custom"]), label: z.string(), startDate: day, endDateExclusive: day }).strict(),
        status: z.array(z.string()),
        supervisorId: z.string().nullable(),
        clientId: z.string().nullable(),
        search: z.string().nullable(),
        upcomingDays: z.number(),
        behindThresholdPts: z.number(),
        page: z.number(),
        limit: z.number(),
        sort: z.string(),
        order: z.enum(["asc", "desc"]),
        schedule: z.enum(["delayed"]).nullable(),
      })
      .strict(),
    kpis: z
      .object({
        projects: z.object({ activeCount: z.number(), upcomingCount: z.number(), delayedCount: z.number() }).strict(),
        team: z.object({ assignedEmployees: z.number(), absentToday: z.number(), available: z.number() }).strict(),
        money: z
          .object({
            contractualHT: money,
            completedHT: money,
            invoicedHT: money,
            invoicedInPeriodHT: money,
            paymentsReceivedTTC: money,
            paymentsReceivedToDateTTC: money,
            outstandingTTC: money,
            closedOutstandingTTC: money,
            completedNotInvoicedHT: money,
            remainingToInvoiceOnContractHT: money,
            marginIndicator: money.optional(),
          })
          .strict()
          .optional(),
      })
      .strict(),
    projects: z.object({ items: z.array(row), pagination: z.object({ page: z.number(), limit: z.number(), total: z.number(), totalPages: z.number() }).strict() }).strict(),
    alerts: z.object({ delays: z.array(z.object({ id: z.string() }).passthrough()), materials: z.array(z.object({ id: z.string() }).passthrough()) }).strict(),
    charts: z
      .object({
        monthly: z.array(z.object({ key: z.string(), label: z.string(), completedHT: money, invoicedHT: money, paymentsTTC: money }).strict()).optional(),
        statusBreakdown: z.array(z.object({ status: z.string(), count: z.number() }).strict()),
        progressDistribution: z.array(z.object({ bucket: z.string(), count: z.number() }).strict()),
      })
      .strict(),
    generatedAt: z.string().datetime(),
    cached: z.boolean(),
  })
  .strict();
type Dashboard = z.infer<typeof responseSchema>;

async function dashboard(request: Parameters<typeof send>[0], url: string, headers: Record<string, string>): Promise<Dashboard> {
  const response = await send(request, "GET", url, headers);
  expect(response.status(), await response.text()).toBe(200);
  return responseSchema.parse(await response.json());
}

function expectNoMoney(body: unknown) {
  const keys = keysOf(body);
  for (const key of MONEY_KEYS) expect(keys.has(key), `money key ${key} present`).toBe(false);
}

test.describe("access", () => {
  test("401 without a session; 403 feature off (Beta) and without constructionDashboard:view (secretary)", async ({ request }) => {
    await expectStatus(await send(request, "GET", BASE), 401);
    await expectStatus(await send(request, "GET", BASE, as(beta)), 403, "Feature disabled");
    await expectStatus(await send(request, "GET", golden(), delta("secretary")), 403);
    await expectStatus(await send(request, "GET", BASE, as(alpha, "secretary")), 403);
  });

  test("400 for each invalid filter (validation shape, field path, i18n key)", async ({ request }) => {
    const cases: Array<[string, string, string]> = [
      ["period=week", "period", "invalidPeriod"],
      ["period=month&month=13", "month", "invalidPeriod"],
      ["period=custom&startDate=2026-03-02&endDate=2026-03-01", "endDate", "endBeforeStart"],
      ["status=active", "status", "invalidStatus"],
      ["supervisorId=nope", "supervisorId", "invalidId"],
      ["clientId=64b0000000000000000000f", "clientId", "invalidId"],
      ["limit=101", "limit", "invalidLimit"],
      ["page=0", "page", "invalidPage"],
      ["upcomingDays=91", "upcomingDays", "invalidUpcomingDays"],
      ["behindThresholdPts=0", "behindThresholdPts", "invalidThreshold"],
      ["sort=budget", "sort", "invalidSort"],
      ["order=up", "order", "invalidOrder"],
      ["schedule=late", "schedule", "invalidSchedule"],
      ["asOf=yesterday", "asOf", "invalidAsOf"],
    ];
    for (const [query, field, key] of cases) {
      const body = await expectValidationError(await send(request, "GET", `${BASE}?${query}`, as(alpha)), field);
      expect(body.message, query).toBe(`__i18n__:construction.errors.${key}`);
    }
    const unknown = await send(request, "GET", `${BASE}?foo=1`, as(alpha));
    expect(unknown.status()).toBe(400);
    expect((await unknown.json()).message).toBe("__i18n__:construction.errors.unknownParam");
  });
});

test.describe("golden numbers (Delta Chantiers, M08 §5)", () => {
  test("administrator, default statuses: every KPI, rows, alerts", async ({ request }) => {
    const body = await dashboard(request, golden(), delta("administrator"));
    expect(body.asOf).toBe(ASOF);
    expect(body.filters.schedule).toBeNull();
    expect(body.kpis.projects).toEqual({ activeCount: 1, upcomingCount: 1, delayedCount: 1 });
    expect(body.kpis.team).toEqual({ assignedEmployees: 4, absentToday: 1, available: 3 });
    expect(body.kpis.money).toMatchObject({
      contractualHT: cents(21000),
      completedHT: cents(5500),
      invoicedHT: cents(4300),
      paymentsReceivedTTC: cents(3000),
      outstandingTTC: cents(2031),
      closedOutstandingTTC: 0,
      completedNotInvoicedHT: cents(1200),
      remainingToInvoiceOnContractHT: cents(16700),
    });
    expect(body.projects.items.map((item) => item.projectId)).toEqual([G.projects.p1.id, G.projects.p2.id]);
    expect(body.projects.items[0]).toMatchObject({ progressPct: 61.1111, expectedPct: 73.3333, scheduleStatus: "behind", teamCount: 3, absentCount: 1, href: `/projects/${G.projects.p1.id}` });
    expect(body.alerts.delays.map((alert) => alert.id)).toEqual([G.alerts.delay]);
    expect(body.alerts.materials.map((alert) => alert.id)).toEqual([G.alerts.shortage, G.alerts.risk]);
    expect(body.alerts.materials[0]).toMatchObject({ kind: "shortage", quantity: 30, href: `/projects/${G.projects.p2.id}?tab=materials` });
    expect(body.alerts.materials[1]).toMatchObject({ kind: "delivery_risk", reason: "late", expectedDate: "2027-01-12" });
  });

  test("schedule=delayed (M08-D13): table P1 only, KPIs and alerts unchanged", async ({ request }) => {
    const all = await dashboard(request, golden(), delta("administrator"));
    const delayed = await dashboard(request, golden("&schedule=delayed"), delta("administrator"));
    expect(delayed.projects.items.map((item) => item.projectId)).toEqual([G.projects.p1.id]);
    expect(delayed.projects.pagination.total).toBe(1);
    expect(delayed.filters.schedule).toBe("delayed");
    expect(all.filters.schedule).toBeNull();
    expect(delayed.kpis).toEqual(all.kpis);
    expect(delayed.alerts).toEqual(all.alerts);
  });

  test("status=all: contract 26,000, completed 10,500, invoiced 9,300, payments 8,850, not invoiced 1,200", async ({ request }) => {
    const body = await dashboard(request, golden("&status=all"), delta("administrator"));
    expect(body.kpis.money).toMatchObject({ contractualHT: cents(26000), completedHT: cents(10500), invoicedHT: cents(9300), paymentsReceivedTTC: cents(8850), completedNotInvoicedHT: cents(1200) });
  });

  test("supervisorId=S2: only P2, contract 12,000, 1 assigned, no delay, 2 material alerts", async ({ request }) => {
    const body = await dashboard(request, golden(`&supervisorId=${G.users.s2.id}`), delta("administrator"));
    expect(body.projects.items.map((item) => item.projectId)).toEqual([G.projects.p2.id]);
    expect(body.kpis.money?.contractualHT).toBe(cents(12000));
    expect(body.kpis.team.assignedEmployees).toBe(1);
    expect(body.alerts.delays).toHaveLength(0);
    expect(body.alerts.materials).toHaveLength(2);
  });

  test("period = December 2026: invoiced in period 2,300, payments 660, snapshots unchanged", async ({ request }) => {
    const body = await dashboard(request, `${BASE}?period=month&year=2026&month=12&asOf=${encodeURIComponent(ASOF)}`, delta("administrator"));
    expect(body.kpis.money).toMatchObject({ invoicedInPeriodHT: cents(2300), paymentsReceivedTTC: cents(660), contractualHT: cents(21000), invoicedHT: cents(4300), outstandingTTC: cents(2031) });
  });

  // read_only's default money view is asserted in tests/security/m08-dashboard-security.spec.ts, the only spec that
  // reads or overrides Delta's read_only role-matrix row (M08-D20: no race in a single-invocation run).
  test("manager S1 has projectFinancials:view → same money", async ({ request }) => {
    for (const role of ["s1"] as const) {
      const body = await dashboard(request, golden(), delta(role));
      expect(body.kpis.money?.contractualHT, role).toBe(cents(21000));
      expect(body.projects.items).toHaveLength(2);
    }
  });
});

test.describe("field staff: no money, own projects only (M08-D9)", () => {
  test("technician E1: only P1, operational numbers, no money key anywhere", async ({ request }) => {
    const response = await send(request, "GET", golden(), delta("e1"));
    expect(response.status()).toBe(200);
    const raw = await response.json();
    expectNoMoney(raw);
    const body = responseSchema.parse(raw);
    expect(body.projects.items.map((item) => item.projectId)).toEqual([G.projects.p1.id]);
    expect(body.kpis).toEqual({ projects: { activeCount: 1, upcomingCount: 0, delayedCount: 1 }, team: { assignedEmployees: 3, absentToday: 1, available: 2 } });
    expect(body.projects.items[0]).toMatchObject({ progressPct: 61.1111, scheduleStatus: "behind" });
    for (const alert of body.alerts.materials) expect(Object.keys(alert).some((key) => /price|cost|amount|total/i.test(key))).toBe(false);
  });

  test("standard_user: no money key; a money sort → 403 for field staff", async ({ request }) => {
    const response = await send(request, "GET", golden("&status=all"), delta("standard_user"));
    expect(response.status()).toBe(200);
    expectNoMoney(await response.json());
    for (const sort of ["contractualHT", "completedNotInvoicedHT"]) {
      await expectStatus(await send(request, "GET", golden(`&sort=${sort}`), delta("e1")), 403, "__i18n__:construction.errors.moneySortForbidden");
    }
    await expectStatus(await send(request, "GET", golden("&sort=progressPct"), delta("e1")), 200);
  });
});

test.describe.serial("cache and freshness", () => {
  let own: OwnProject | null = null;
  // A fixed asOf one day ahead: identical calls share the same cache minute, the progress recorded now counts.
  const asOf = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

  test.afterAll(async ({ request }) => {
    await deleteOwnProject(request, own);
  });

  test("golden: the second identical call is cached", async ({ request }) => {
    const url = golden(`&upcomingDays=${31 + Math.floor(Math.random() * 59)}&behindThresholdPts=${11 + Math.floor(Math.random() * 39)}`);
    const first = await dashboard(request, url, delta("administrator"));
    const second = await dashboard(request, url, delta("administrator"));
    expect(first.cached).toBe(false);
    expect(second.cached).toBe(true);
    expect(second.generatedAt).toBe(first.generatedAt);
    expect(second.kpis).toEqual(first.kpis);
  });

  test("after a progress POST the next call is fresh with the new completed value (own Alpha planned project)", async ({ request }) => {
    own = await createOwnProject(request, "M08 dashboard freshness");
    const number = (await (await send(request, "GET", `/api/projects/${own.projectId}`, as(alpha))).json()).item.number as string;
    // createOwnProject (m07/b34-fixtures) creates the project as « planned » since the client report of 17 Dec 2026;
    // recording progress may start it, so the row is found by its number alone.
    const url = `${BASE}?search=${encodeURIComponent(number)}&asOf=${encodeURIComponent(asOf)}`;

    const rowOf = (body: Dashboard) => body.projects.items.find((item) => item.projectId === own!.projectId);
    const before = await dashboard(request, url, as(alpha));
    expect(rowOf(before)).toMatchObject({ status: "planned", contractualHT: 1_096_000, completedHT: 0 });
    // (No cached=true assertion on Alpha: other specs write Alpha concurrently and legitimately bump its version.)

    const progress = await send(request, "POST", `/api/projects/${own.projectId}/work-items/${own.wi1}/progress`, as(alpha), { mode: "quantity", value: 40 });
    expect(progress.status(), await progress.text()).toBe(201);

    const after = await dashboard(request, url, as(alpha));
    expect(after.cached).toBe(false);
    expect(rowOf(after)).toMatchObject({ completedHT: 400_000 });
    expect((after.kpis.money?.completedHT ?? 0) - (before.kpis.money?.completedHT ?? 0)).toBe(400_000);
  });
});
