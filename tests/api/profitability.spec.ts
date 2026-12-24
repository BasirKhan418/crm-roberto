/**
 * M03/B6: API contract of time entries, cost rates, catalogue cost prices and profitability (01-TESTING §4.3).
 * Alpha only; entries created here are deleted, the technician's seeded cost rate (45) is restored.
 * Feature-off checks live in m02-feature-flags.spec.ts.
 */
import { expect, test } from "@playwright/test";
import { z } from "zod";

import { alpha, as, beta, expectStatus, expectValidationError, send, UNKNOWN_ID } from "./helpers";

const resultShape = {
  revenue: z.number(),
  invoiced: z.boolean(),
  labourHours: z.number(),
  hoursWithoutRate: z.number(),
  labourCost: z.number(),
  expenses: z.number(),
  materials: z.literal(0),
  purchases: z.literal(0),
  totalCost: z.number(),
  margin: z.number().nullable(),
  marginPct: z.number().nullable(),
  contractValue: z.number().nullable(),
  estimatedCost: z.number().nullable(),
  projectedMargin: z.number().nullable(),
  projectedMarginPct: z.number().nullable(),
  projectedCount: z.number(),
  budgetUsedPct: z.number().nullable(),
  missingRates: z.boolean(),
};
const projectSchema = z.object({
  success: z.literal(true),
  item: z.object({
    ...resultShape,
    projectId: z.string(),
    number: z.string(),
    name: z.string(),
    amendmentsExclTax: z.number(),
    // « Livré, facture à recevoir » (client report 24 Dec 2026 P2-26).
    deliveredNotInvoiced: z.number(),
    range: z.object({}).passthrough(),
    byUser: z.array(z.object({ userId: z.string(), userName: z.string().nullable(), hours: z.number(), hoursWithoutRate: z.number(), labourCost: z.number() }).strict()),
  }).strict(),
}).strict();
const reportSchema = z.object({
  success: z.literal(true),
  groupBy: z.enum(["project", "client", "month"]),
  range: z.object({}).passthrough(),
  items: z.array(z.object({ ...resultShape, key: z.string(), label: z.string(), projectCount: z.number() }).passthrough()),
  totals: z.object({ ...resultShape, projectCount: z.number() }).strict(),
}).strict();
const entrySchema = z.object({
  _id: z.string(),
  companyId: z.string(),
  projectId: z.string(),
  userId: z.string(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  hours: z.number(),
  billable: z.boolean(),
  editable: z.boolean(),
  userName: z.string().nullable(),
  project: z.object({ _id: z.string(), number: z.string(), name: z.string() }).nullable(),
}).passthrough();
const listSchema = z.object({
  success: z.literal(true),
  items: z.array(entrySchema),
  pagination: z.object({ page: z.number(), limit: z.number(), total: z.number(), totalPages: z.number() }),
  totals: z.object({ hours: z.number(), byUser: z.array(z.object({ userId: z.string(), userName: z.string().nullable(), hours: z.number() })) }),
}).strict();

const today = () => new Date().toISOString().slice(0, 10);
const MONEY = /costRateSnapshot|"cost"|amountExclTax|hourlyCostRate|totals":\{"quotes/;

test.describe("/api/profitability + /api/projects/[id]/profitability", () => {
  test("401 / 403 without projectFinancials / 404 / 400", async ({ request }) => {
    const projectUrl = `/api/projects/${alpha.projects.inProgress}/profitability`;
    await expectStatus(await send(request, "GET", "/api/profitability", {}), 401);
    for (const role of ["technician", "secretary", "standard_user"] as const) {
      await expectStatus(await send(request, "GET", "/api/profitability", as(alpha, role)), 403);
      await expectStatus(await send(request, "GET", projectUrl, as(alpha, role)), 403);
    }
    await expectStatus(await send(request, "GET", `/api/projects/${beta.projects.inProgress}/profitability`, as(alpha)), 404);
    await expectStatus(await send(request, "GET", `/api/projects/${UNKNOWN_ID}/profitability`, as(alpha)), 404);
    await expectValidationError(await send(request, "GET", "/api/profitability?groupBy=week", as(alpha)), "groupBy");
    await expectValidationError(await send(request, "GET", `${projectUrl}?from=2026-12-02&to=2026-12-01`, as(alpha)), "to");
  });

  test("admin and read_only get the project profitability and the report per project / client / month", async ({ request }) => {
    for (const role of ["administrator", "read_only", "manager"] as const) {
      const response = await send(request, "GET", `/api/projects/${alpha.projects.inProgress}/profitability`, as(alpha, role));
      expect(response.status()).toBe(200);
      const item = projectSchema.parse(await response.json()).item;
      // Seed: technician 8 h × 45 + manager 4 h × 60 = 600; standard user 3 h without a rate.
      expect(item.labourCost).toBeGreaterThanOrEqual(600);
      expect(item.hoursWithoutRate).toBeGreaterThanOrEqual(3);
      expect(item.missingRates).toBe(true);
      expect(item.byUser.find((row) => row.userId === alpha.users.technician!.id)).toMatchObject({ hours: 8, labourCost: 360 });
    }
    for (const groupBy of ["project", "client", "month"] as const) {
      const report = reportSchema.parse(await (await send(request, "GET", `/api/profitability?groupBy=${groupBy}`, as(alpha))).json());
      expect(report.groupBy).toBe(groupBy);
      expect(report.items.length).toBeGreaterThan(0);
      expect(JSON.stringify(report)).not.toContain(beta.projects.inProgress);
    }
  });

  test("no money anywhere on the project for a technician, although time entries exist", async ({ request }) => {
    const technician = as(alpha, "technician");
    const list = await send(request, "GET", "/api/projects", technician);
    expect(list.status()).toBe(200);
    expect(JSON.stringify(await list.json())).not.toMatch(MONEY);
    const summary = await send(request, "GET", `/api/projects/${alpha.projects.inProgress}/summary`, technician);
    expect(summary.status()).toBe(200);
    expect(JSON.stringify(await summary.json())).not.toMatch(MONEY);
    const entries = listSchema.parse(await (await send(request, "GET", `/api/time-entries?projectId=${alpha.projects.inProgress}`, technician)).json());
    expect(entries.items.map((row) => row._id)).toEqual([alpha.timeEntries.technician]);
    expect(JSON.stringify(entries)).not.toMatch(MONEY);
  });
});

test.describe("/api/time-entries", () => {
  test("401 / 403 / 400 / 404 cross-company", async ({ request }) => {
    const body = { projectId: alpha.projects.inProgress, date: today(), hours: 1 };
    await expectStatus(await send(request, "GET", "/api/time-entries", {}), 401);
    await expectStatus(await send(request, "POST", "/api/time-entries", {}, body), 401);
    await expectStatus(await send(request, "POST", "/api/time-entries", as(alpha, "technician"), body), 403);
    await expectStatus(await send(request, "GET", `/api/time-entries?userId=${alpha.users.manager!.id}`, as(alpha, "standard_user")), 403);
    await expectValidationError(await send(request, "POST", "/api/time-entries", as(alpha, "standard_user"), { ...body, hours: 0.3 }), "hours");
    await expectValidationError(await send(request, "POST", "/api/time-entries", as(alpha, "standard_user"), { ...body, date: "2026-02-30" }), "date");
    await expectStatus(await send(request, "POST", "/api/time-entries", as(alpha), { ...body, projectId: beta.projects.inProgress }), 404);
    await expectStatus(await send(request, "PATCH", `/api/time-entries/${beta.timeEntries.manager}`, as(alpha), { hours: 2 }), 404);
    await expectStatus(await send(request, "DELETE", `/api/time-entries/${UNKNOWN_ID}`, as(alpha)), 404);
    const limited = await send(request, "GET", "/api/time-entries?limit=500", as(alpha));
    expect(listSchema.parse(await limited.json()).pagination.limit).toBe(100);
  });

  test("standard user logs own hours (no cost fields), admin sees the cost, then the entry is deleted", async ({ request }) => {
    const response = await send(request, "POST", "/api/time-entries", as(alpha, "standard_user"), {
      projectId: alpha.projects.inProgress,
      date: today(),
      hours: 1.25,
      note: "API contract",
      costRateSnapshot: 999,
      companyId: beta.id,
    });
    expect(response.status(), await response.text()).toBe(201);
    const item = entrySchema.parse((await response.json()).item);
    try {
      expect(item).toMatchObject({ companyId: alpha.id, userId: alpha.users.standard_user!.id, hours: 1.25, editable: true });
      expect(item).not.toHaveProperty("costRateSnapshot");
      const admin = listSchema.parse(await (await send(request, "GET", `/api/time-entries?userId=${alpha.users.standard_user!.id}&from=${today()}&to=${today()}`, as(alpha))).json());
      const seen = admin.items.find((row) => row._id === item._id);
      expect(seen).toMatchObject({ costRateSnapshot: null, cost: null });
      const updated = await send(request, "PATCH", `/api/time-entries/${item._id}`, as(alpha, "standard_user"), { hours: 1.5 });
      expect(updated.status()).toBe(200);
      expect((await updated.json()).item).toMatchObject({ hours: 1.5 });
    } finally {
      await expectStatus(await send(request, "DELETE", `/api/time-entries/${item._id}`, as(alpha, "standard_user")), 200);
    }
  });
});

test.describe("cost rates + catalogue cost price", () => {
  test("PATCH /api/settings/users/[id]/cost-rate: 401 / 403 / 400 / 404, admin sets and restores", async ({ request }) => {
    const url = `/api/settings/users/${alpha.users.technician!.id}/cost-rate`;
    await expectStatus(await send(request, "PATCH", url, {}, { hourlyCostRate: 50 }), 401);
    await expectStatus(await send(request, "PATCH", url, as(alpha, "manager"), { hourlyCostRate: 50 }), 403);
    await expectValidationError(await send(request, "PATCH", url, as(alpha), { hourlyCostRate: -1 }), "hourlyCostRate");
    await expectStatus(await send(request, "PATCH", `/api/settings/users/${beta.users.technician!.id}/cost-rate`, as(alpha), { hourlyCostRate: 50 }), 404);
    try {
      const response = await send(request, "PATCH", url, as(alpha), { hourlyCostRate: 47.5 });
      expect(response.status()).toBe(200);
      expect((await response.json()).item).toEqual({ _id: alpha.users.technician!.id, name: expect.any(String), hourlyCostRate: 47.5 });
    } finally {
      await expectStatus(await send(request, "PATCH", url, as(alpha), { hourlyCostRate: 45 }), 200);
    }
    const users = await (await send(request, "GET", "/api/settings/users", as(alpha))).json();
    expect(users.users.find((row: { _id: string }) => row._id === alpha.users.technician!.id)).toMatchObject({ hourlyCostRate: 45 });
    const readOnly = await (await send(request, "GET", "/api/settings/users", as(alpha, "read_only"))).json();
    expect(readOnly.users.find((row: { _id: string }) => row._id === alpha.users.technician!.id)).toMatchObject({ hourlyCostRate: 45 });
  });

  test("catalogue cost price + margin only for projectFinancials or catalogue:manage", async ({ request }) => {
    const url = `/api/catalogue/${alpha.catalogueItems[0]}`;
    const admin = (await (await send(request, "GET", url, as(alpha))).json()).data;
    expect(admin).toMatchObject({ priceExcludingTax: 1000, costPriceExcludingTax: 600, marginPct: 40 });
    const secretary = await send(request, "GET", url, as(alpha, "secretary"));
    expect(secretary.status()).toBe(200);
    const stripped = (await secretary.json()).data;
    expect(stripped.priceExcludingTax).toBe(1000);
    expect(stripped).not.toHaveProperty("costPriceExcludingTax");
    expect(stripped).not.toHaveProperty("marginPct");
    const list = await (await send(request, "GET", "/api/catalogue?limit=100", as(alpha, "secretary"))).json();
    expect(JSON.stringify(list)).not.toContain("costPriceExcludingTax");
    await expectValidationError(await send(request, "PATCH", url, as(alpha), { costPriceExcludingTax: -5 }), "costPriceExcludingTax");
  });
});
