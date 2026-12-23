/**
 * M06/B3 (T3): /api/materials, /api/materials/[id], …/movements, …/adjust, …/receive on Alpha. Full response shapes
 * (strict Zod), 400 with the field path (quantities > 0 with at most 3 decimals: 1.2345 → 400), 404 for unknown,
 * malformed and Beta ids, money keys absent for the technician / standard user / secretary (recursive key scan,
 * M06-D5), pagination cap 100 and pages past the end, the ledger history newest first, 409 conflicts, soft delete.
 * Uses its own materials (unique names); every one is emptied and deleted afterwards. Role matrix + 401:
 * materials-role-matrix.spec.ts.
 */
import { randomUUID } from "crypto";

import { expect, test, type APIRequestContext } from "@playwright/test";
import { z } from "zod";

import { alpha, as, beta, expectStatus, expectValidationError, send, UNKNOWN_ID } from "../helpers";

const MONEY_KEYS = ["purchasePriceExclTax", "unitPriceExclTax", "unitCostExclTax", "totalExclTax", "vatAmount", "totalInclTax", "totalVat", "totals"];
const MOVEMENT_TYPES = z.enum(["receipt", "reservation", "release", "consumption", "adjustment", "return"]);
const person = z.object({ _id: z.string(), name: z.string() }).strict().nullable();
const iso = z.string().datetime();

const materialShape = {
  _id: z.string(),
  sku: z.string().nullable(),
  name: z.string(),
  description: z.string().nullable(),
  unit: z.string(),
  category: z.string().nullable(),
  catalogueItemId: z.string().nullable(),
  defaultSupplierId: z.string().nullable(),
  supplier: z.object({ _id: z.string(), name: z.string() }).strict().nullable(),
  vatRate: z.number(),
  reorderLevel: z.number(),
  stockOnHand: z.number(),
  stockReserved: z.number(),
  available: z.number(),
  // Client spec 21 Dec 2026 §5.2-5.3: packaging, waste, location; the offers carry no price without the cost right.
  packaging: z.object({ label: z.string(), contentQty: z.number() }).strict().nullable(),
  wastagePercent: z.number(),
  location: z.string().nullable(),
  priceHistory: z.array(z.object({ supplierId: z.string(), supplierName: z.string(), deliveryDate: z.string().nullable(), leadDays: z.number().nullable(), accepted: z.boolean(), priceRequestId: z.string().nullable(), at: iso.nullable() }).strict()),
  lowStock: z.boolean(),
  isActive: z.boolean(),
  externalRef: z.object({ provider: z.string().nullable(), id: z.string().nullable() }).strict(),
  createdAt: iso.nullable(),
  updatedAt: iso.nullable(),
};
const materialWithMoney = z.object({ ...materialShape, purchasePriceExclTax: z.number().nullable(), priceHistory: z.array(z.object({ supplierId: z.string(), supplierName: z.string(), deliveryDate: z.string().nullable(), leadDays: z.number().nullable(), accepted: z.boolean(), priceRequestId: z.string().nullable(), at: iso.nullable(), unitPriceExclTax: z.number() }).strict()) }).strict();
const materialWithoutMoney = z.object(materialShape).strict();

const movementShape = {
  _id: z.string(),
  materialId: z.string(),
  type: MOVEMENT_TYPES,
  quantity: z.number(),
  fromReservedQty: z.number(),
  projectId: z.string().nullable(),
  requirementId: z.string().nullable(),
  purchaseOrderId: z.string().nullable(),
  purchaseOrderLineId: z.string().nullable(),
  mediaId: z.string().nullable(),
  note: z.string().nullable(),
  performedBy: person,
  occurredAt: iso,
};
const movementWithMoney = z.object({ ...movementShape, unitCostExclTax: z.number().nullable() }).strict();
const movementWithoutMoney = z.object(movementShape).strict();
const pagination = z.object({ page: z.number().int(), limit: z.number().int(), total: z.number().int(), totalPages: z.number().int() }).strict();
const stockChange = z.object({ success: z.literal(true), item: z.object({ material: materialWithMoney, movement: movementWithMoney }).strict() }).strict();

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
const created: string[] = [];

async function newMaterial(request: APIRequestContext, extra: Record<string, unknown> = {}) {
  const response = await send(request, "POST", "/api/materials", admin(), { name: `M06 spec ${randomUUID()}`, unit: "kg", ...extra });
  expect(response.status(), await response.text()).toBe(201);
  const item = materialWithMoney.parse((await response.json()).item);
  created.push(item._id);
  return item;
}

test.describe.configure({ mode: "serial" });

test.afterAll(async ({ request }) => {
  for (const id of created) {
    const current = await send(request, "GET", `/api/materials/${id}`, admin());
    if (current.status() !== 200) continue;
    const item = materialWithMoney.parse((await current.json()).item);
    if (item.stockOnHand !== 0) await send(request, "POST", `/api/materials/${id}/adjust`, admin(), { quantity: -item.stockOnHand, reason: "spec cleanup" });
    expect((await send(request, "DELETE", `/api/materials/${id}`, admin())).status()).toBe(200);
  }
});

test("create → get → patch → list: full shapes, trimmed input, stock caches and companyId ignored", async ({ request }) => {
  const name = `M06 spec ${randomUUID()}`;
  const sku = `SPEC-${randomUUID().slice(0, 8)}`;
  const response = await send(request, "POST", "/api/materials", admin(), {
    name: `  ${name}  `,
    unit: "m²",
    sku,
    category: "Cloisons",
    defaultSupplierId: alpha.suppliers[1],
    purchasePriceExclTax: 4.15,
    vatRate: 17,
    reorderLevel: 2.5,
    stockOnHand: 999,
    stockReserved: 9,
    companyId: beta.id,
  });
  await expectStatus(response, 201);
  const item = materialWithMoney.parse((await response.json()).item);
  created.push(item._id);
  expect(item).toMatchObject({ name, sku, unit: "m²", category: "Cloisons", purchasePriceExclTax: 4.15, stockOnHand: 0, stockReserved: 0, available: 0, lowStock: true, isActive: true, defaultSupplierId: alpha.suppliers[1] });
  expect(item.supplier?._id).toBe(alpha.suppliers[1]);

  const fetched = await send(request, "GET", `/api/materials/${item._id}`, admin());
  expect(z.object({ success: z.literal(true), item: materialWithMoney }).strict().parse(await fetched.json()).item).toEqual(item);

  const patched = await send(request, "PATCH", `/api/materials/${item._id}`, as(alpha, "manager"), { description: "BA13 standard", reorderLevel: 0, stockOnHand: 50 });
  await expectStatus(patched, 200);
  expect(materialWithMoney.parse((await patched.json()).item)).toMatchObject({ description: "BA13 standard", reorderLevel: 0, lowStock: false, stockOnHand: 0 });

  const listed = await send(request, "GET", `/api/materials?search=${encodeURIComponent(name)}`, admin());
  const list = z.object({ success: z.literal(true), items: z.array(materialWithMoney), pagination, filters: z.object({ categories: z.array(z.string()), suppliers: z.array(z.object({ _id: z.string(), name: z.string() }).strict()) }).strict() }).strict().parse(await listed.json());
  expect(list.items.map((row) => row._id)).toEqual([item._id]);
  expect(list.pagination).toEqual({ page: 1, limit: 20, total: 1, totalPages: 1 });

  const duplicate = await send(request, "POST", "/api/materials", admin(), { name: "dup", unit: "kg", sku });
  await expectStatus(duplicate, 409, "__i18n__:materials.skuInUse");
});

test("400 with the field path on invalid bodies", async ({ request }) => {
  const cases: Array<[Record<string, unknown>, string]> = [
    [{ unit: "kg" }, "name"],
    [{ name: " ", unit: "kg" }, "name"],
    [{ name: "x" }, "unit"],
    [{ name: "x", unit: "x".repeat(21) }, "unit"],
    [{ name: "x", unit: "kg", sku: "x".repeat(61) }, "sku"],
    [{ name: "x", unit: "kg", purchasePriceExclTax: 1.234 }, "purchasePriceExclTax"],
    [{ name: "x", unit: "kg", purchasePriceExclTax: -1 }, "purchasePriceExclTax"],
    [{ name: "x", unit: "kg", vatRate: 101 }, "vatRate"],
    [{ name: "x", unit: "kg", reorderLevel: 1.2345 }, "reorderLevel"],
    [{ name: "x", unit: "kg", defaultSupplierId: "nope" }, "defaultSupplierId"],
    [{ name: "x", unit: "kg", defaultSupplierId: beta.suppliers[0] }, "defaultSupplierId"],
    [{ name: "x", unit: "kg", isActive: "yes" }, "isActive"],
  ];
  for (const [body, field] of cases) await expectValidationError(await send(request, "POST", "/api/materials", admin(), body), field);
  const material = await newMaterial(request);
  await expectValidationError(await send(request, "PATCH", `/api/materials/${material._id}`, admin(), { name: "" }), "name");
  await expectValidationError(await send(request, "POST", `/api/materials/${material._id}/receive`, admin(), { quantity: 1.2345 }), "quantity");
  await expectValidationError(await send(request, "POST", `/api/materials/${material._id}/receive`, admin(), { quantity: 0 }), "quantity");
  await expectValidationError(await send(request, "POST", `/api/materials/${material._id}/receive`, admin(), { quantity: 1, unitCostExclTax: 0.001 }), "unitCostExclTax");
  await expectValidationError(await send(request, "POST", `/api/materials/${material._id}/adjust`, admin(), { quantity: 0, reason: "x" }), "quantity");
  await expectValidationError(await send(request, "POST", `/api/materials/${material._id}/adjust`, admin(), { quantity: 1 }), "reason");
  await expectValidationError(await send(request, "GET", `/api/materials/${material._id}/movements?type=teleport`, admin()), "type");
  await expectValidationError(await send(request, "GET", "/api/materials?supplierId=%7B%22%24gt%22%3A%22%22%7D", admin()), "supplierId");
});

test("404 for unknown, malformed and Beta ids on every material route; no Beta data leaks", async ({ request }) => {
  for (const id of [UNKNOWN_ID, "nope", beta.materials.cement]) {
    const calls: Array<["GET" | "PATCH" | "DELETE" | "POST", string, unknown?]> = [
      ["GET", `/api/materials/${id}`],
      ["PATCH", `/api/materials/${id}`, { name: "Cross-company" }],
      ["DELETE", `/api/materials/${id}`],
      ["GET", `/api/materials/${id}/movements`],
      ["POST", `/api/materials/${id}/adjust`, { quantity: 1, reason: "x" }],
      ["POST", `/api/materials/${id}/receive`, { quantity: 1 }],
    ];
    for (const [method, url, body] of calls) {
      const response = await send(request, method, url, admin(), body);
      await expectStatus(response, 404, "__i18n__:materials.notFound");
    }
  }
  const listed = await (await send(request, "GET", "/api/materials?limit=100", admin())).text();
  expect(listed).not.toContain(beta.materials.cement);
});

test("receive and adjust go through the ledger; history newest first, paginated; 409 below zero; seeded stock readable", async ({ request }) => {
  const material = await newMaterial(request, { purchasePriceExclTax: 2 });
  const received = await send(request, "POST", `/api/materials/${material._id}/receive`, admin(), { quantity: 12.5, unitCostExclTax: 1.95, note: "Counter purchase" });
  await expectStatus(received, 201);
  expect(stockChange.parse(await received.json()).item).toMatchObject({
    material: { stockOnHand: 12.5, stockReserved: 0, available: 12.5 },
    movement: { type: "receipt", quantity: 12.5, unitCostExclTax: 1.95, note: "Counter purchase", performedBy: { _id: alpha.users.administrator!.id } },
  });
  const adjusted = await send(request, "POST", `/api/materials/${material._id}/adjust`, as(alpha, "manager"), { quantity: -0.5, reason: "Torn bag" });
  await expectStatus(adjusted, 201);
  expect(stockChange.parse(await adjusted.json()).item).toMatchObject({ material: { stockOnHand: 12 }, movement: { type: "adjustment", quantity: -0.5, unitCostExclTax: null, note: "Torn bag" } });
  await expectStatus(await send(request, "POST", `/api/materials/${material._id}/adjust`, admin(), { quantity: -12.001, reason: "x" }), 409, "__i18n__:materials.ledger.negativeOnHand");

  const history = await send(request, "GET", `/api/materials/${material._id}/movements?limit=1`, admin());
  const page1 = z.object({ success: z.literal(true), items: z.array(movementWithMoney), pagination }).strict().parse(await history.json());
  expect(page1.items.map((row) => row.type)).toEqual(["adjustment"]);
  expect(page1.pagination).toEqual({ page: 1, limit: 1, total: 2, totalPages: 2 });
  const page2 = await (await send(request, "GET", `/api/materials/${material._id}/movements?limit=1&page=2`, admin())).json();
  expect(page2.items.map((row: { type: string }) => row.type)).toEqual(["receipt"]);
  const past = await (await send(request, "GET", `/api/materials/${material._id}/movements?page=50`, admin())).json();
  expect(past.items).toEqual([]);
  const capped = await (await send(request, "GET", `/api/materials/${material._id}/movements?limit=500`, admin())).json();
  expect(capped.pagination.limit).toBe(100);

  // The seeded cement (100 on hand, 20 reserved) is readable with its consistent ledger.
  const cement = materialWithMoney.parse((await (await send(request, "GET", `/api/materials/${alpha.materials.cement}`, admin())).json()).item);
  expect(cement.stockOnHand - cement.stockReserved).toBe(cement.available);
  const seededHistory = await (await send(request, "GET", `/api/materials/${alpha.materials.cement}/movements`, admin())).json();
  expect(seededHistory.items.map((row: { type: string }) => row.type)).toEqual(expect.arrayContaining(["receipt", "reservation"]));
});

test("list: pagination cap 100, page past the end → [], filters", async ({ request }) => {
  const capped = await send(request, "GET", "/api/materials?limit=500", admin());
  await expectStatus(capped, 200);
  expect((await capped.json()).pagination.limit).toBe(100);
  const past = await (await send(request, "GET", "/api/materials?page=999", admin())).json();
  expect(past.items).toEqual([]);
  const low = await (await send(request, "GET", "/api/materials?lowStock=true&limit=100", admin())).json();
  expect(low.items.map((row: { _id: string }) => row._id)).toContain(alpha.materials.conduit);
  const bySupplier = await (await send(request, "GET", `/api/materials?supplierId=${alpha.suppliers[1]}&limit=100`, admin())).json();
  expect(bySupplier.items.map((row: { _id: string }) => row._id)).toEqual(expect.arrayContaining([alpha.materials.plaster, alpha.materials.rail]));
  expect(bySupplier.items.map((row: { _id: string }) => row._id)).not.toContain(alpha.materials.render);
});

test("money keys are absent for the technician, the standard user and the secretary; present for read_only", async ({ request }) => {
  const material = await newMaterial(request, { purchasePriceExclTax: 3.3 });
  await send(request, "POST", `/api/materials/${material._id}/receive`, admin(), { quantity: 1, unitCostExclTax: 3.1 });
  for (const role of ["technician", "standard_user", "secretary"] as const) {
    const urls = ["/api/materials?limit=100", `/api/materials/${material._id}`, `/api/materials/${material._id}/movements`, `/api/materials/${alpha.materials.cement}`];
    for (const url of urls) {
      const response = await send(request, "GET", url, as(alpha, role));
      await expectStatus(response, 200);
      const body = await response.json();
      expect(moneyKeysIn(body), `${role} ${url}`).toEqual([]);
    }
    const single = await (await send(request, "GET", `/api/materials/${material._id}`, as(alpha, role))).json();
    materialWithoutMoney.parse(single.item);
    const history = await (await send(request, "GET", `/api/materials/${material._id}/movements`, as(alpha, role))).json();
    z.array(movementWithoutMoney).parse(history.items);
  }
  const readOnly = await (await send(request, "GET", `/api/materials/${material._id}`, as(alpha, "read_only"))).json();
  expect(materialWithMoney.parse(readOnly.item).purchasePriceExclTax).toBe(3.3);
});

test("DELETE: 409 while stock remains, then soft delete → 404", async ({ request }) => {
  const material = await newMaterial(request);
  await send(request, "POST", `/api/materials/${material._id}/receive`, admin(), { quantity: 2 });
  await expectStatus(await send(request, "DELETE", `/api/materials/${material._id}`, admin()), 409, "__i18n__:materials.inUse");
  await expectStatus(await send(request, "POST", `/api/materials/${material._id}/adjust`, admin(), { quantity: -2, reason: "Counted" }), 201);
  const deleted = await send(request, "DELETE", `/api/materials/${material._id}`, admin());
  await expectStatus(deleted, 200);
  expect(await deleted.json()).toEqual({ success: true, item: { _id: material._id } });
  await expectStatus(await send(request, "GET", `/api/materials/${material._id}`, admin()), 404);
  await expectStatus(await send(request, "DELETE", `/api/materials/${material._id}`, admin()), 404);
});
