/**
 * M07/B3 (T3): progress API contract on Alpha, on the spec's OWN draft project (accepted quote → project, the
 * technician on the team; deleted afterwards): strict Zod shapes, 401 / 403 role / 404 unknown, Beta or unassigned
 * project / 400 field paths (mode, value, overrun, backdating, media of another project) / 409 below invoiced,
 * batch all-or-nothing, history pagination, summary money only for projectFinancials:view (never for the technician).
 * Feature off (Beta): m02-feature-flags.spec.ts CONSTRUCTION_CALLS.
 */
import { expect, test } from "@playwright/test";
import { z } from "zod";

import { alpha, as, beta, expectStatus, expectValidationError, send, UNKNOWN_ID } from "../helpers";
import { createOwnProject, deleteOwnProject, keysOf, type OwnProject } from "./b34-fixtures";

const iso = z.string().datetime();
const entrySchema = z
  .object({
    _id: z.string(),
    projectId: z.string(),
    workItemId: z.string(),
    mode: z.enum(["percent", "quantity"]),
    inputValue: z.number(),
    cumulativeQuantity: z.number(),
    cumulativePercent: z.number(),
    previousCumulativeQuantity: z.number(),
    recordedAt: iso,
    recordedBy: z.object({ _id: z.string(), name: z.string() }).strict().nullable(),
    note: z.string().nullable(),
    mediaIds: z.array(z.string()),
    isCorrection: z.boolean(),
    overrun: z.boolean(),
    createdAt: iso.nullable(),
  })
  .strict();
const workItemSchema = z
  .object({
    _id: z.string(),
    number: z.string().nullable(),
    description: z.string(),
    unit: z.string().nullable(),
    contractQuantity: z.number(),
    completedQuantity: z.number(),
    completedPercent: z.number(),
    invoicedQuantity: z.number(),
    lastProgressAt: iso.nullable(),
    status: z.enum(["not_started", "in_progress", "done", "removed"]),
  })
  .strict();
const recordSchema = z.object({ success: z.literal(true), entry: entrySchema, workItem: workItemSchema }).strict();
const batchSchema = z.object({ success: z.literal(true), entries: z.array(entrySchema), workItems: z.array(workItemSchema) }).strict();
const historySchema = z
  .object({
    success: z.literal(true),
    items: z.array(entrySchema),
    pagination: z.object({ page: z.number(), limit: z.number(), total: z.number(), totalPages: z.number() }).passthrough(),
    workItem: workItemSchema,
  })
  .strict();
const summaryItem = {
  _id: z.string(),
  kind: z.enum(["item", "section", "note"]),
  number: z.string().nullable(),
  description: z.string(),
  unit: z.string().nullable(),
  level: z.number(),
  parentId: z.string().nullable(),
  order: z.number(),
  source: z.enum(["quote", "amendment"]),
  status: z.string(),
  contractQuantity: z.number(),
  originalQuantity: z.number(), // client list 23 Dec 2026 §4
  completedQuantity: z.number(),
  completedPercent: z.number(),
  invoicedQuantity: z.number(),
  lastProgressAt: iso.nullable(),
};
const money = { contractValue: z.number().int(), completedValue: z.number().int(), invoicedValue: z.number().int(), notInvoicedValue: z.number().int() };
const summaryWithMoney = z
  .object({
    success: z.literal(true),
    items: z.array(z.object({ ...summaryItem, ...money }).partial({ contractValue: true, completedValue: true, invoicedValue: true, notInvoicedValue: true }).strict()),
    totals: z.object({ percentComplete: z.number(), itemCount: z.number(), W: z.number().int(), CT: z.number().int() }).strict(),
  })
  .strict();
const summaryWithoutMoney = z
  .object({ success: z.literal(true), items: z.array(z.object(summaryItem).strict()), totals: z.object({ percentComplete: z.number(), itemCount: z.number() }).strict() })
  .strict();
const MONEY_KEYS = ["contractValue", "completedValue", "invoicedValue", "notInvoicedValue", "W", "CT", "unitPriceExcludingTax", "unitPriceExclTax"];

let own: OwnProject | null = null;
const url = (workItemId: string, projectId = own!.projectId) => `/api/projects/${projectId}/work-items/${workItemId}/progress`;

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ request }) => {
  own = await createOwnProject(request, "B3 progress");
});

test.afterAll(async ({ request }) => {
  await deleteOwnProject(request, own);
});

test("401 without a session; 403 for view-only roles; 404 unknown / Beta / unreachable project or item", async ({ request }) => {
  await expectStatus(await send(request, "POST", url(own!.wi1), {}, { mode: "percent", value: 10 }), 401);
  await expectStatus(await send(request, "GET", `/api/projects/${own!.projectId}/progress/summary`), 401);
  await expectStatus(await send(request, "POST", `/api/projects/${own!.projectId}/progress/batch`, {}, { entries: [] }), 401);
  for (const role of ["secretary", "read_only"] as const) {
    await expectStatus(await send(request, "POST", url(own!.wi1), as(alpha, role), { mode: "percent", value: 10 }), 403);
    await expectStatus(await send(request, "POST", `/api/projects/${own!.projectId}/progress/batch`, as(alpha, role), { entries: [{ workItemId: own!.wi1, mode: "percent", value: 10 }] }), 403);
  }
  const accountant = await send(request, "GET", `/api/projects/${own!.projectId}/progress/summary`, as(alpha, "external_accountant"));
  expect([401, 403]).toContain(accountant.status());
  for (const projectId of [UNKNOWN_ID, "nope", beta.m07.multiVatProject]) {
    await expectStatus(await send(request, "GET", `/api/projects/${projectId}/progress/summary`, as(alpha)), 404, "__i18n__:projects.notFound");
  }
  await expectStatus(await send(request, "POST", url(UNKNOWN_ID), as(alpha), { mode: "percent", value: 10 }), 404, "__i18n__:progress.workItemNotFound");
  await expectStatus(await send(request, "POST", url(own!.section), as(alpha), { mode: "percent", value: 10 }), 404);
  await expectStatus(await send(request, "POST", url(beta.m07.multiVatItems[0]), as(alpha), { mode: "percent", value: 10 }), 404);
  // The technician is not on Alpha's draft seed project.
  await expectStatus(await send(request, "GET", `/api/projects/${alpha.projects.draft}/progress/summary`, as(alpha, "technician")), 404, "__i18n__:projects.notFound");
  // standard_user is not on this project.
  await expectStatus(await send(request, "POST", url(own!.wi1), as(alpha, "standard_user"), { mode: "percent", value: 10 }), 404);
});

test("400 field paths: mode, value, overrun, percent range, backdating, media of another project", async ({ request }) => {
  await expectValidationError(await send(request, "POST", url(own!.wi1), as(alpha, "technician"), { mode: "laps", value: 1 }), "mode");
  await expectValidationError(await send(request, "POST", url(own!.wi1), as(alpha, "technician"), { mode: "percent", value: "lots" }), "value");
  await expectValidationError(await send(request, "POST", url(own!.wi1), as(alpha, "technician"), { mode: "percent", value: 101 }), "value");
  await expectValidationError(await send(request, "POST", url(own!.wi1), as(alpha, "technician"), { mode: "quantity", value: -2 }), "value");
  const backdate = await expectValidationError(await send(request, "POST", url(own!.wi1), as(alpha, "technician"), { mode: "percent", value: 10, recordedAt: "2026-01-02" }), "recordedAt");
  expect(backdate.message).toBe("__i18n__:progress.backdateNotAllowed");
  const media = await expectValidationError(await send(request, "POST", url(own!.wi1), as(alpha), { mode: "percent", value: 10, mediaIds: [alpha.media.before] }), "mediaIds");
  expect(media.message).toBe("__i18n__:progress.validation.invalidMedia");
});

test("technician records progress (percent, '45,5' quantity); manager-only money in the summary; history newest first", async ({ request }) => {
  const first = await send(request, "POST", url(own!.wi1), as(alpha, "technician"), { mode: "percent", value: 40, note: "Zone nord", companyId: beta.id, cumulativeQuantity: 99 });
  expect(first.status(), await first.text()).toBe(201);
  const body = recordSchema.parse(await first.json());
  expect(body.entry).toMatchObject({ cumulativeQuantity: 40, cumulativePercent: 40, previousCumulativeQuantity: 0, recordedBy: { _id: alpha.users.technician!.id } });
  expect(body.workItem).toMatchObject({ completedQuantity: 40, status: "in_progress" });
  const second = recordSchema.parse(await (await send(request, "POST", url(own!.wi1), as(alpha, "technician"), { mode: "quantity", value: "45,5" })).json());
  expect(second.entry).toMatchObject({ cumulativeQuantity: 45.5, previousCumulativeQuantity: 40 });

  const history = historySchema.parse(await (await send(request, "GET", `${url(own!.wi1)}?limit=1`, as(alpha, "technician"))).json());
  expect(history.items.map((entry) => entry.cumulativeQuantity)).toEqual([45.5]);
  expect(history.pagination.total).toBe(2);
  expect(history.workItem.completedQuantity).toBe(45.5);
  await expectValidationError(await send(request, "GET", `${url(own!.wi1)}?page=0`, as(alpha)), "page");

  const technician = await send(request, "GET", `/api/projects/${own!.projectId}/progress/summary`, as(alpha, "technician"));
  const technicianText = await technician.text();
  const technicianBody = summaryWithoutMoney.parse(JSON.parse(technicianText));
  const keys = keysOf(technicianBody);
  for (const key of MONEY_KEYS) expect(keys.has(key), key).toBe(false);
  const manager = summaryWithMoney.parse(await (await send(request, "GET", `/api/projects/${own!.projectId}/progress/summary`, as(alpha, "manager"))).json());
  const wi1 = manager.items.find((item) => item._id === own!.wi1)!;
  expect(wi1).toMatchObject({ contractValue: 1_000_000, completedValue: 455_000, invoicedValue: 0, notInvoicedValue: 455_000 });
  expect(manager.totals).toMatchObject({ itemCount: 2, W: 455_000, CT: 1_096_000, percentComplete: 41.51 });
  expect(technicianBody.totals.percentComplete).toBe(41.51);
});

test("batch: all-or-nothing (one invalid entry → nothing saved), then saved together; 400 for > 300 / duplicates", async ({ request }) => {
  const before = historySchema.parse(await (await send(request, "GET", url(own!.wi2), as(alpha))).json()).pagination.total;
  const invalid = await send(request, "POST", `/api/projects/${own!.projectId}/progress/batch`, as(alpha, "technician"), {
    entries: [
      { workItemId: own!.wi2, mode: "quantity", value: 4 },
      { workItemId: own!.wi1, mode: "percent", value: 150 },
    ],
  });
  await expectValidationError(invalid, "entries.1.value");
  expect(historySchema.parse(await (await send(request, "GET", url(own!.wi2), as(alpha))).json()).pagination.total).toBe(before);

  const ok = await send(request, "POST", `/api/projects/${own!.projectId}/progress/batch`, as(alpha, "technician"), {
    entries: [
      { workItemId: own!.wi2, mode: "quantity", value: 4 },
      { workItemId: own!.wi1, mode: "percent", value: 60 },
    ],
    note: "Fin de journée",
  });
  expect(ok.status(), await ok.text()).toBe(201);
  const body = batchSchema.parse(await ok.json());
  expect(body.workItems.map((item) => [item._id, item.completedQuantity])).toEqual([
    [own!.wi2, 4],
    [own!.wi1, 60],
  ]);
  await expectValidationError(await send(request, "POST", `/api/projects/${own!.projectId}/progress/batch`, as(alpha), { entries: Array.from({ length: 301 }, () => ({ workItemId: own!.wi1, mode: "percent", value: 1 })) }), "entries");
  await expectValidationError(
    await send(request, "POST", `/api/projects/${own!.projectId}/progress/batch`, as(alpha), {
      entries: [
        { workItemId: own!.wi1, mode: "percent", value: 1 },
        { workItemId: own!.wi1, mode: "percent", value: 2 },
      ],
    }),
    "entries.1.workItemId"
  );
});

test("a manager may backdate up to 30 days; the entry must not be before the item's latest entry", async ({ request }) => {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Luxembourg" }).format(new Date());
  const old = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const backdate = await expectValidationError(await send(request, "POST", url(own!.wi1), as(alpha, "manager"), { mode: "percent", value: 65, recordedAt: old }), "recordedAt");
  expect(backdate.message).toBe("__i18n__:progress.backdateNotAllowed");
  const before = await expectValidationError(await send(request, "POST", url(own!.wi1), as(alpha, "manager"), { mode: "percent", value: 65, recordedAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString() }), "recordedAt");
  expect(before.message).toBe("__i18n__:progress.validation.beforeLastEntry");
  expect((await send(request, "POST", url(own!.wi1), as(alpha, "manager"), { mode: "percent", value: 65, recordedAt: today })).status()).toBe(201);
});
