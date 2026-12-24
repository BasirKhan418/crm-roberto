/**
 * M06/B3 (T3): project material requirements, reserve / release / consume, from-work-items and the materials overview
 * on Alpha. Strict response shapes, 400 field paths (quantities: 1.2345 → 400), 404 for unknown / malformed / Beta ids
 * (project AND requirement), the project gate for field staff (a project they are not on → 404), site consumption by
 * the technician on their project (no money in any answer), pagination cap / page past the end, totals only for
 * callers with the material cost right. Uses its own draft project (technician in the team) and materials; cleaned
 * afterwards. from-work-items runs on the seeded quote project and proves the work items are never changed (its
 * requirements are deleted afterwards). Role matrix + 401: materials-role-matrix.spec.ts.
 */
import { randomUUID } from "crypto";

import { expect, test, type APIRequestContext } from "@playwright/test";
import { z } from "zod";

import { alpha, as, beta, expectStatus, expectValidationError, send, UNKNOWN_ID } from "../helpers";

const MONEY_KEYS = ["purchasePriceExclTax", "unitPriceExclTax", "unitCostExclTax", "totalExclTax", "vatAmount", "totalInclTax", "totalVat", "totals"];
const STATUSES = z.enum(["open", "partially_reserved", "reserved", "ordered", "partially_received", "available", "consumed", "cancelled"]);
const iso = z.string().datetime();
const requirementSchema = z
  .object({
    _id: z.string(),
    projectId: z.string(),
    materialId: z.string(),
    material: z.object({ _id: z.string(), name: z.string(), unit: z.string(), sku: z.string().nullable() }).strict().nullable(),
    workItemId: z.string().nullable(),
    workItem: z.object({ _id: z.string(), number: z.string().nullable(), description: z.string() }).strict().nullable(),
    requiredQty: z.number(),
    reservedQty: z.number(),
    orderedQty: z.number(),
    receivedQty: z.number(),
    consumedQty: z.number(),
    shortage: z.number(),
    status: STATUSES,
    neededBy: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
    notes: z.string().nullable(),
    createdAt: iso.nullable(),
    updatedAt: iso.nullable(),
  })
  .strict();
const pagination = z.object({ page: z.number().int(), limit: z.number().int(), total: z.number().int(), totalPages: z.number().int() }).strict();
const movementShape = {
  _id: z.string(),
  materialId: z.string(),
  type: z.enum(["receipt", "reservation", "release", "consumption", "adjustment", "return"]),
  quantity: z.number(),
  fromReservedQty: z.number(),
  projectId: z.string().nullable(),
  requirementId: z.string().nullable(),
  purchaseOrderId: z.string().nullable(),
  purchaseOrderLineId: z.string().nullable(),
  mediaId: z.string().nullable(),
  note: z.string().nullable(),
  performedBy: z.object({ _id: z.string(), name: z.string() }).strict().nullable(),
  occurredAt: iso,
};
const actionSchema = (withMoney: boolean) =>
  z
    .object({
      success: z.literal(true),
      item: z
        .object({
          requirement: requirementSchema,
          material: z.object({ _id: z.string(), stockOnHand: z.number(), stockReserved: z.number(), available: z.number() }).strict(),
          movement: withMoney ? z.object({ ...movementShape, unitCostExclTax: z.number().nullable() }).strict() : z.object(movementShape).strict(),
        })
        .strict(),
    })
    .strict();
const riskFlags = z.array(z.enum(["overdue", "short_delivery", "needed_before_expected"]));
// Client report 24 Dec 2026 P1-09: what is on the site now.
const overviewItem = requirementSchema.extend({ available: z.number(), riskFlags, onSiteQty: z.number().optional() });
const totalsSchema = z.object({ requiredExclTax: z.number(), reservedExclTax: z.number(), shortageExclTax: z.number(), consumedExclTax: z.number() }).strict();
const overviewWithMoney = z.object({ success: z.literal(true), item: z.object({ projectId: z.string(), items: z.array(overviewItem), totals: totalsSchema }).strict() }).strict();
const overviewWithoutMoney = z.object({ success: z.literal(true), item: z.object({ projectId: z.string(), items: z.array(overviewItem) }).strict() }).strict();

function moneyKeysIn(value: unknown, found = new Set<string>()): string[] {
  if (Array.isArray(value)) value.forEach((item) => moneyKeysIn(item, found));
  else if (value && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      if (MONEY_KEYS.includes(key)) found.add(key);
      moneyKeysIn(item, found);
    }
  }
  return [...found];
}

const admin = () => as(alpha);
let projectId = "";
let materialId = "";
let base = "";
const requirements: Array<{ projectId: string; id: string }> = [];

async function newRequirement(request: APIRequestContext, body: Record<string, unknown>, project = projectId) {
  const response = await send(request, "POST", `/api/projects/${project}/material-requirements`, admin(), body);
  expect(response.status(), await response.text()).toBe(201);
  const item = requirementSchema.parse(z.object({ success: z.literal(true), item: z.unknown() }).strict().parse(await response.json()).item);
  requirements.push({ projectId: project, id: item._id });
  return item;
}

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ request }) => {
  const project = await send(request, "POST", "/api/projects", admin(), {
    name: `M06 materials ${randomUUID()}`,
    clientId: alpha.clients[0],
    supervisorId: alpha.users.manager!.id,
    teamUserIds: [alpha.users.technician!.id],
  });
  expect(project.status(), await project.text()).toBe(201);
  projectId = (await project.json()).item._id;
  base = `/api/projects/${projectId}/material-requirements`;
  const material = await send(request, "POST", "/api/materials", admin(), { name: `M06 req spec ${randomUUID()}`, unit: "sac", purchasePriceExclTax: 0 });
  expect(material.status()).toBe(201);
  materialId = (await material.json()).item._id;
  expect((await send(request, "POST", `/api/materials/${materialId}/receive`, admin(), { quantity: 10 })).status()).toBe(201);
});

test.afterAll(async ({ request }) => {
  for (const row of requirements) {
    const response = await send(request, "DELETE", `/api/projects/${row.projectId}/material-requirements/${row.id}`, admin());
    expect([200, 404]).toContain(response.status());
  }
  const current = await (await send(request, "GET", `/api/materials/${materialId}`, admin())).json();
  if (current.item?.stockOnHand) await send(request, "POST", `/api/materials/${materialId}/adjust`, admin(), { quantity: -current.item.stockOnHand, reason: "spec cleanup" });
  expect((await send(request, "DELETE", `/api/materials/${materialId}`, admin())).status()).toBe(200);
  expect((await send(request, "DELETE", `/api/projects/${projectId}`, admin())).status()).toBe(200);
});

test("create / list / patch: shapes, server-side quantities, status re-derived", async ({ request }) => {
  const created = await newRequirement(request, { materialId, requiredQty: 6, neededBy: "2031-05-04", notes: "Ground floor", reservedQty: 6, status: "available", companyId: beta.id });
  expect(created).toMatchObject({ projectId, materialId, requiredQty: 6, reservedQty: 0, orderedQty: 0, receivedQty: 0, consumedQty: 0, shortage: 6, status: "open", neededBy: "2031-05-04", notes: "Ground floor" });
  expect(created.material?.unit).toBe("sac");

  const listed = await send(request, "GET", base, admin());
  const list = z.object({ success: z.literal(true), items: z.array(requirementSchema), pagination }).strict().parse(await listed.json());
  expect(list.items.map((row) => row._id)).toEqual([created._id]);
  expect(list.pagination).toEqual({ page: 1, limit: 20, total: 1, totalPages: 1 });
  expect((await (await send(request, "GET", `${base}?limit=500`, admin())).json()).pagination.limit).toBe(100);
  expect((await (await send(request, "GET", `${base}?page=99`, admin())).json()).items).toEqual([]);
  expect((await (await send(request, "GET", `${base}?status=reserved`, admin())).json()).items).toEqual([]);

  const patched = await send(request, "PATCH", `${base}/${created._id}`, as(alpha, "manager"), { requiredQty: 5.5, neededBy: null, consumedQty: 9 });
  await expectStatus(patched, 200);
  expect(requirementSchema.parse((await patched.json()).item)).toMatchObject({ requiredQty: 5.5, consumedQty: 0, neededBy: null, status: "open" });
});

test("400 field paths; 404 for unknown / malformed / Beta project and requirement ids", async ({ request }) => {
  const cases: Array<[Record<string, unknown>, string]> = [
    [{ requiredQty: 1 }, "materialId"],
    [{ materialId: "nope", requiredQty: 1 }, "materialId"],
    [{ materialId: beta.materials.cement, requiredQty: 1 }, "materialId"],
    [{ materialId, requiredQty: 1.2345 }, "requiredQty"],
    [{ materialId, requiredQty: 0 }, "requiredQty"],
    [{ materialId, requiredQty: 1, neededBy: "04/05/2031" }, "neededBy"],
    [{ materialId, requiredQty: 1, workItemId: alpha.quoteProject.workItems[1] }, "workItemId"],
    [{ materialId, requiredQty: 1, notes: "x".repeat(1001) }, "notes"],
  ];
  for (const [body, field] of cases) await expectValidationError(await send(request, "POST", base, admin(), body), field);
  const requirement = await newRequirement(request, { materialId, requiredQty: 1 });
  await expectValidationError(await send(request, "PATCH", `${base}/${requirement._id}`, admin(), { requiredQty: 1.2345 }), "requiredQty");
  await expectValidationError(await send(request, "POST", `${base}/${requirement._id}/reserve`, admin(), { quantity: -1 }), "quantity");
  await expectValidationError(await send(request, "POST", `${base}/${requirement._id}/release`, admin(), {}), "quantity");
  await expectValidationError(await send(request, "POST", `${base}/${requirement._id}/consume`, admin(), { quantity: 1.0001 }), "quantity");
  await expectValidationError(await send(request, "POST", `${base}/${requirement._id}/consume`, admin(), { quantity: 1, mediaId: alpha.media.before }), "mediaId");

  for (const project of [UNKNOWN_ID, "nope", beta.projects.inProgress]) {
    await expectStatus(await send(request, "GET", `/api/projects/${project}/material-requirements`, admin()), 404);
    await expectStatus(await send(request, "POST", `/api/projects/${project}/material-requirements`, admin(), { materialId, requiredQty: 1 }), 404);
    await expectStatus(await send(request, "GET", `/api/projects/${project}/materials/overview`, admin()), 404);
    await expectStatus(await send(request, "POST", `/api/projects/${project}/material-requirements/from-work-items`, admin(), { workItemIds: [UNKNOWN_ID], ratios: [{ materialId, qtyPerUnit: 1 }] }), 404);
  }
  for (const id of [UNKNOWN_ID, "nope", beta.requirements.stocked, alpha.requirements.stocked]) {
    const calls: Array<["PATCH" | "DELETE" | "POST", string, unknown?]> = [
      ["PATCH", `${base}/${id}`, { notes: "x" }],
      ["DELETE", `${base}/${id}`],
      ["POST", `${base}/${id}/reserve`, {}],
      ["POST", `${base}/${id}/release`, { quantity: 1 }],
      ["POST", `${base}/${id}/consume`, { quantity: 1 }],
    ];
    for (const [method, url, body] of calls) await expectStatus(await send(request, method, url, admin(), body), 404, "__i18n__:materials.requirementNotFound");
  }
});

test("reserve (default quantity) → release → consume by the technician on their project; 409 on conflicts; no money for field staff", async ({ request }) => {
  const requirement = await newRequirement(request, { materialId, requiredQty: 4 });
  const reserved = await send(request, "POST", `${base}/${requirement._id}/reserve`, as(alpha, "manager"), {});
  await expectStatus(reserved, 201);
  expect(actionSchema(true).parse(await reserved.json()).item).toMatchObject({ requirement: { reservedQty: 4, status: "reserved", shortage: 0 }, movement: { type: "reservation", quantity: 4, projectId } });
  await expectStatus(await send(request, "POST", `${base}/${requirement._id}/reserve`, admin(), {}), 409, "__i18n__:materials.ledger.exceedsRequirement");
  await expectStatus(await send(request, "POST", `${base}/${requirement._id}/release`, admin(), { quantity: 4.001 }), 409, "__i18n__:materials.ledger.insufficientReserved");
  const released = await send(request, "POST", `${base}/${requirement._id}/release`, admin(), { quantity: 1.5 });
  expect(actionSchema(true).parse(await released.json()).item.requirement).toMatchObject({ reservedQty: 2.5, status: "partially_reserved" });

  const consumed = await send(request, "POST", `${base}/${requirement._id}/consume`, as(alpha, "technician"), { quantity: 2.5, note: "Mixed on site" });
  await expectStatus(consumed, 201);
  const body = await consumed.json();
  expect(moneyKeysIn(body)).toEqual([]);
  expect(actionSchema(false).parse(body).item).toMatchObject({ requirement: { reservedQty: 0, consumedQty: 2.5, shortage: 1.5 }, movement: { type: "consumption", quantity: 2.5, fromReservedQty: 2.5, note: "Mixed on site", performedBy: { _id: alpha.users.technician!.id } } });
  // 10 received − 2.5 consumed = 7.5 on hand, nothing reserved any more: 7.501 → 409.
  await expectStatus(await send(request, "POST", `${base}/${requirement._id}/consume`, as(alpha, "technician"), { quantity: 7.501 }), 409, "__i18n__:materials.ledger.insufficientAvailable");
  // The standard user is not on this project → 404; secretary / read_only → 403.
  await expectStatus(await send(request, "POST", `${base}/${requirement._id}/consume`, as(alpha, "standard_user"), { quantity: 1 }), 404);
  await expectStatus(await send(request, "GET", base, as(alpha, "standard_user")), 404);
  for (const role of ["secretary", "read_only"] as const) await expectStatus(await send(request, "POST", `${base}/${requirement._id}/consume`, as(alpha, role), { quantity: 1 }), 403, "Forbidden");

  for (const role of ["technician", "standard_user"] as const) {
    const material = await (await send(request, "GET", `/api/materials/${materialId}/movements`, as(alpha, role))).json();
    expect(moneyKeysIn(material), role).toEqual([]);
  }
  const technicianList = await (await send(request, "GET", base, as(alpha, "technician"))).json();
  expect(moneyKeysIn(technicianList)).toEqual([]);
});

test("overview: shortage + status per requirement; totals for the administrator / read_only, none for field staff and the secretary", async ({ request }) => {
  // The consumption above was costed at 0 € (price 0 at that moment): tests/api/profitability.spec.ts expects Alpha's
  // materials cost to stay 0 while specs run in parallel. The price set now values the requirements, not past consumptions.
  await expectStatus(await send(request, "PATCH", `/api/materials/${materialId}`, admin(), { purchasePriceExclTax: 8.35 }), 200);
  const adminView = await send(request, "GET", `/api/projects/${projectId}/materials/overview`, admin());
  await expectStatus(adminView, 200);
  const withMoney = overviewWithMoney.parse(await adminView.json()).item;
  expect(withMoney.projectId).toBe(projectId);
  expect(withMoney.items.length).toBeGreaterThan(0);
  // lib/money.ts roundMoney, once per line, then summed and rounded.
  const roundMoney = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
  const required = roundMoney(withMoney.items.reduce((sum, row) => sum + roundMoney(row.requiredQty * 8.35), 0));
  expect(withMoney.totals.requiredExclTax).toBe(required);
  expect(withMoney.totals.consumedExclTax).toBe(0); // cost snapshot of the consumption (price 0 then); valued consumptions: tests/integration/materials
  expect(overviewWithMoney.parse(await (await send(request, "GET", `/api/projects/${projectId}/materials/overview`, as(alpha, "read_only"))).json()).item.totals).toEqual(withMoney.totals);
  for (const role of ["technician", "secretary"] as const) {
    const response = await send(request, "GET", `/api/projects/${projectId}/materials/overview`, as(alpha, role));
    await expectStatus(response, 200);
    const body = await response.json();
    expect(moneyKeysIn(body), role).toEqual([]);
    expect(overviewWithoutMoney.parse(body).item.items).toHaveLength(withMoney.items.length);
  }
  await expectStatus(await send(request, "GET", `/api/projects/${projectId}/materials/overview`, as(alpha, "standard_user")), 404);
  // The seeded in-progress project: stocked 20/20 reserved, partial 2.5/5, zero stock 40 ordered on the sent order.
  const seeded = overviewWithMoney.parse(await (await send(request, "GET", `/api/projects/${alpha.projects.inProgress}/materials/overview`, as(alpha, "manager"))).json()).item;
  const byId = new Map(seeded.items.map((row) => [row._id, row]));
  expect(byId.get(alpha.requirements.stocked)).toMatchObject({ requiredQty: 20, reservedQty: 20, shortage: 0, status: "reserved" });
  expect(byId.get(alpha.requirements.partial)).toMatchObject({ requiredQty: 5, reservedQty: 2.5, shortage: 2.5, status: "partially_reserved" });
  expect(byId.get(alpha.requirements.zeroStock)).toMatchObject({ requiredQty: 40, orderedQty: 40, shortage: 0, status: "ordered" });
});

test("from-work-items on the quote project: contractQuantity × qtyPerUnit; section rows skipped; work items never changed", async ({ request }) => {
  const project = alpha.quoteProject.project;
  const snapshot = async () =>
    ((await (await send(request, "GET", `/api/projects/${project}/work-items`, admin())).json()).items as Array<Record<string, unknown>>).map((row) => [
      row._id,
      row.kind,
      row.number,
      row.description,
      row.contractQuantity,
      row.unitPriceExcludingTax,
      row.contractAmountExcludingTax,
    ]);
  const before = await snapshot();
  const [section, wall] = [alpha.quoteProject.workItems[0], alpha.quoteProject.workItems[1]];
  const response = await send(request, "POST", `/api/projects/${project}/material-requirements/from-work-items`, as(alpha, "manager"), {
    workItemIds: [section, wall],
    ratios: [{ materialId, qtyPerUnit: 0.333 }],
    neededBy: "2031-06-01",
  });
  await expectStatus(response, 201);
  const body = z
    .object({ success: z.literal(true), items: z.array(requirementSchema), skipped: z.array(z.object({ workItemId: z.string(), materialId: z.string() }).strict()) })
    .strict()
    .parse(await response.json());
  for (const item of body.items) requirements.push({ projectId: project, id: item._id });
  expect(body.items.map((row) => [row.workItemId, row.requiredQty, row.neededBy, row.workItem?.number])).toEqual([[wall, 4.163, "2031-06-01", "1.1"]]);
  expect(body.skipped).toEqual([{ workItemId: section, materialId }]);
  expect(await snapshot()).toEqual(before);

  await expectValidationError(await send(request, "POST", `/api/projects/${projectId}/material-requirements/from-work-items`, admin(), { workItemIds: [wall], ratios: [{ materialId, qtyPerUnit: 1 }] }), "workItemIds.0");
  await expectValidationError(await send(request, "POST", `/api/projects/${project}/material-requirements/from-work-items`, admin(), { workItemIds: [wall], ratios: [{ materialId: beta.materials.cement, qtyPerUnit: 1 }] }), "ratios.0.materialId");
  await expectValidationError(await send(request, "POST", `/api/projects/${project}/material-requirements/from-work-items`, admin(), { workItemIds: [wall], ratios: [{ materialId, qtyPerUnit: 1.2345 }] }), "ratios.0.qtyPerUnit");
  await expectValidationError(await send(request, "POST", `/api/projects/${project}/material-requirements/from-work-items`, admin(), { workItemIds: [], ratios: [{ materialId, qtyPerUnit: 1 }] }), "workItemIds");
});

test("DELETE releases the reservation and soft-deletes; second delete → 404", async ({ request }) => {
  const requirement = await newRequirement(request, { materialId, requiredQty: 1 });
  await expectStatus(await send(request, "POST", `${base}/${requirement._id}/reserve`, admin(), {}), 201);
  const before = (await (await send(request, "GET", `/api/materials/${materialId}`, admin())).json()).item.stockReserved as number;
  const deleted = await send(request, "DELETE", `${base}/${requirement._id}`, admin());
  await expectStatus(deleted, 200);
  expect(await deleted.json()).toEqual({ success: true, item: { _id: requirement._id } });
  expect((await (await send(request, "GET", `/api/materials/${materialId}`, admin())).json()).item.stockReserved).toBe(before - 1);
  await expectStatus(await send(request, "DELETE", `${base}/${requirement._id}`, admin()), 404);
});
