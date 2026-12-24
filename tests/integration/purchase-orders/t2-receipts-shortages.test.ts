/**
 * M06/T2: purchase-order receipts and from-shortages grouping, gaps of purchase-orders.test.ts (B4), through the REAL
 * route handlers (session mocked) on a replica set.
 * Receipts: a two-line order (with / without requirement) received in decimal parts until complete (ledger, caches ==
 * replay, requirement status ordered → partially_received → available after each step); concurrent receipts of one
 * line behind a barrier (exactly one is recorded, never an over-delivery); the same receiptId sent concurrently
 * (recorded once); an allowed over-delivery (received > ordered, nothing short, the order is closed); a receipt after
 * the requirement was cancelled (stock in, no reservation, requirement untouched).
 * From shortages: partially ordered (only the remainder), partially received (still on order), fully ordered,
 * cancelled and consumed requirements; two requirements of one material (two lines on one draft); a material without
 * supplier + two suppliers; two concurrent runs order every shortage once.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Material from "@/db/models/Material";
import MaterialRequirement from "@/db/models/MaterialRequirement";
import PurchaseOrder from "@/db/models/PurchaseOrder";
import StockMovement from "@/db/models/StockMovement";
import { requirementShortage } from "@/lib/materials/overview";
import { recomputeStock } from "@/lib/materials/stock-ledger";
import { makeMaterial, makeMaterialRequirement, makeSupplier } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { request, type SessionUser } from "../custom-fields/helpers";
import { buildMaterialsWorld, type MaterialsWorld } from "../materials/helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { POST as createRoute } from "@/app/api/purchase-orders/route";
import { POST as fromShortagesRoute } from "@/app/api/purchase-orders/from-shortages/route";
import { POST as submitRoute } from "@/app/api/purchase-orders/[id]/submit/route";
import { POST as approveRoute } from "@/app/api/purchase-orders/[id]/approve/route";
import { POST as sendRoute } from "@/app/api/purchase-orders/[id]/send/route";
import { POST as cancelRoute } from "@/app/api/purchase-orders/[id]/cancel/route";
import { POST as receiptsRoute } from "@/app/api/purchase-orders/[id]/receipts/route";
import { DELETE as deleteRequirementRoute } from "@/app/api/projects/[id]/material-requirements/[reqId]/route";

let W: MaterialsWorld;
let supplierA2: string;
type Line = { _id: string; materialId: string; requirementId: string | null; quantity: number; receivedQty: number };
type Order = { _id: string; status: string; supplierId: string; lines: Line[]; receipts: Array<{ _id: string }> };

const as = (user: SessionUser) => {
  session.user = user;
};

async function call(handler: (req: never, ctx: never) => Promise<Response>, body: unknown, params?: Record<string, string>) {
  const response = await handler(request("http://localhost/x", "POST", body) as never, (params ? { params: Promise.resolve(params) } : undefined) as never);
  return { status: response.status, body: await response.json() };
}

function barrier() {
  let open!: () => void;
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { gate, open };
}

async function requirementOf(id: unknown) {
  return MaterialRequirement.findOne({ _id: id }).lean<{ requiredQty: number; reservedQty: number; orderedQty: number; receivedQty: number; consumedQty: number; status: string }>();
}

async function expectConsistent(materialId: unknown) {
  const row = await Material.findOne({ _id: materialId }).lean<{ stockOnHand: number; stockReserved: number }>();
  const replay = await recomputeStock(W.A.companyId, String(materialId));
  expect({ onHand: row!.stockOnHand, reserved: row!.stockReserved }).toEqual(replay);
  return replay;
}

async function material(name: string, supplier: string | null = W.supplierA, price = 2.5) {
  return makeMaterial({ companyId: W.A.companyId, name: `${name} ${new mongoose.Types.ObjectId().toHexString().slice(-5)}`, defaultSupplierId: supplier, purchasePriceExclTax: price });
}

async function requirement(materialId: unknown, requiredQty: number) {
  return makeMaterialRequirement({ companyId: W.A.companyId, projectId: W.projectA, materialId: String(materialId), requiredQty, createdBy: W.A.admin.id });
}

/** draft (manager) → submitted (manager) → approved (admin) → sent. */
async function sentOrder(lines: Array<Record<string, unknown>>): Promise<Order> {
  as(W.manager);
  const created = await call(createRoute, { supplierId: W.supplierA, projectId: W.projectA, deliveryTarget: "depot", lines });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const id = created.body.item._id as string;
  expect((await call(submitRoute, {}, { id })).status).toBe(200);
  as(W.A.admin);
  expect((await call(approveRoute, {}, { id })).status).toBe(200);
  const sent = await call(sendRoute, { recipients: ["orders@supplier.test"] }, { id });
  expect(sent.status, JSON.stringify(sent.body)).toBe(200);
  return sent.body.item as Order;
}

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  W = await buildMaterialsWorld();
  supplierA2 = String((await makeSupplier({ userId: W.A.admin.id, companyId: W.A.companyId, fullName: "Alpha Plaster Co" }))._id);
  await Promise.all([Material.init(), StockMovement.init(), MaterialRequirement.init(), PurchaseOrder.init()]);
  session.user = W.A.admin;
});

describe("receipts", () => {
  it("a two-line order received in decimal parts: ledger, caches == replay and the requirement status after every step", async () => {
    const tiles = await material("Tiles");
    const glue = await material("Glue");
    const need = await requirement(tiles._id, 12.5);
    const order = await sentOrder([
      { materialId: String(tiles._id), requirementId: String(need._id), quantity: 12.5 },
      { materialId: String(glue._id), quantity: 3 },
    ]);
    const [tileLine, glueLine] = order.lines;
    expect(await requirementOf(need._id)).toMatchObject({ orderedQty: 12.5, status: "ordered" });

    const steps: Array<{ lines: Array<{ lineId: string; quantity: number }>; status: string; requirement: Record<string, unknown> }> = [
      { lines: [{ lineId: tileLine._id, quantity: 2.5 }], status: "partially_received", requirement: { receivedQty: 2.5, reservedQty: 2.5, status: "partially_received" } },
      { lines: [{ lineId: tileLine._id, quantity: 1.25 }, { lineId: glueLine._id, quantity: 3 }], status: "partially_received", requirement: { receivedQty: 3.75, reservedQty: 3.75, status: "partially_received" } },
      { lines: [{ lineId: tileLine._id, quantity: 8.75 }], status: "received", requirement: { receivedQty: 12.5, reservedQty: 12.5, orderedQty: 12.5, status: "available" } },
    ];
    for (const [index, step] of steps.entries()) {
      const response = await call(receiptsRoute, { lines: step.lines }, { id: order._id });
      expect(response.status, `step ${index} ${JSON.stringify(response.body)}`).toBe(201);
      expect(response.body.item.status, `step ${index}`).toBe(step.status);
      expect(await requirementOf(need._id), `step ${index}`).toMatchObject(step.requirement);
      await expectConsistent(tiles._id);
      await expectConsistent(glue._id);
    }
    expect(await recomputeStock(W.A.companyId, String(tiles._id))).toEqual({ onHand: 12.5, reserved: 12.5 });
    // The line without requirement only feeds stock (nothing reserved).
    expect(await recomputeStock(W.A.companyId, String(glue._id))).toEqual({ onHand: 3, reserved: 0 });
    expect(await StockMovement.countDocuments({ companyId: W.A.companyId, purchaseOrderId: new mongoose.Types.ObjectId(order._id), type: "receipt" })).toBe(4);
    const final = await PurchaseOrder.findOne({ _id: order._id }).lean<{ lines: Line[]; receipts: unknown[] }>();
    expect(final!.lines.map((line) => line.receivedQty)).toEqual([12.5, 3]);
    expect(final!.receipts).toHaveLength(3);
    expect((await call(receiptsRoute, { lines: [{ lineId: glueLine._id, quantity: 0.001 }] }, { id: order._id })).status).toBe(409);
  });

  it("6 concurrent receipts of 6 on a 10-unit line (barrier): exactly one is recorded, never an over-delivery", async () => {
    const sand = await material("Sand");
    const need = await requirement(sand._id, 10);
    const order = await sentOrder([{ materialId: String(sand._id), requirementId: String(need._id), quantity: 10 }]);
    const { gate, open } = barrier();
    const attempts = Array.from({ length: 6 }, async () => {
      await gate;
      return call(receiptsRoute, { lines: [{ lineId: order.lines[0]._id, quantity: 6 }] }, { id: order._id });
    });
    open();
    const results = await Promise.all(attempts);
    const statuses = results.map((result) => result.status).sort();
    expect(statuses.filter((status) => status === 201)).toHaveLength(1);
    expect(statuses.every((status) => [201, 400, 409].includes(status)), JSON.stringify(statuses)).toBe(true);
    const stored = await PurchaseOrder.findOne({ _id: order._id }).lean<{ status: string; lines: Line[]; receipts: unknown[] }>();
    expect(stored).toMatchObject({ status: "partially_received", lines: [{ receivedQty: 6 }] });
    expect(stored!.receipts).toHaveLength(1);
    expect(await StockMovement.countDocuments({ materialId: sand._id, type: "receipt" })).toBe(1);
    expect(await requirementOf(need._id)).toMatchObject({ receivedQty: 6, reservedQty: 6, orderedQty: 10 });
    expect(await expectConsistent(sand._id)).toEqual({ onHand: 6, reserved: 6 });
  });

  it("the same receiptId sent 5 times concurrently is recorded once", async () => {
    const lime = await material("Lime");
    const order = await sentOrder([{ materialId: String(lime._id), quantity: 8 }]);
    const receiptId = new mongoose.Types.ObjectId().toHexString();
    const { gate, open } = barrier();
    const attempts = Array.from({ length: 5 }, async () => {
      await gate;
      return call(receiptsRoute, { receiptId, lines: [{ lineId: order.lines[0]._id, quantity: 8 }] }, { id: order._id });
    });
    open();
    const statuses = (await Promise.all(attempts)).map((result) => result.status);
    expect(statuses.filter((status) => status === 201)).toHaveLength(1);
    expect(statuses.every((status) => [200, 201, 409].includes(status)), JSON.stringify(statuses)).toBe(true);
    expect(await StockMovement.countDocuments({ materialId: lime._id })).toBe(1);
    expect((await PurchaseOrder.findOne({ _id: order._id }).lean<{ receipts: unknown[]; status: string }>())).toMatchObject({ status: "received", receipts: [{ _id: new mongoose.Types.ObjectId(receiptId) }] });
    expect(await expectConsistent(lime._id)).toEqual({ onHand: 8, reserved: 0 });
  });

  it("an allowed over-delivery: the ledger receives all of it, received > ordered, nothing short, the order is closed", async () => {
    const gravel = await material("Gravel");
    const need = await requirement(gravel._id, 4);
    const order = await sentOrder([{ materialId: String(gravel._id), requirementId: String(need._id), quantity: 4 }]);
    const response = await call(receiptsRoute, { allowOverDelivery: true, lines: [{ lineId: order.lines[0]._id, quantity: 4.75 }] }, { id: order._id });
    expect(response.status, JSON.stringify(response.body)).toBe(201);
    expect(response.body.item).toMatchObject({ status: "received", lines: [{ quantity: 4, receivedQty: 4.75 }] });
    const after = await requirementOf(need._id);
    expect(after).toMatchObject({ orderedQty: 4, receivedQty: 4.75, reservedQty: 4, status: "available" });
    expect(requirementShortage(after!)).toBe(0);
    expect(await expectConsistent(gravel._id)).toEqual({ onHand: 4.75, reserved: 4 });
    expect((await call(receiptsRoute, { allowOverDelivery: true, lines: [{ lineId: order.lines[0]._id, quantity: 1 }] }, { id: order._id })).status).toBe(409);
    const from = await call(fromShortagesRoute, { projectId: W.projectA, requirementIds: [String(need._id)] });
    expect(from.status).toBe(409);
  });

  it("a receipt after its requirement was deleted / cancelled: stock in, nothing reserved, the requirement untouched", async () => {
    const plaster = await material("Plaster");
    const need = await requirement(plaster._id, 5);
    const order = await sentOrder([{ materialId: String(plaster._id), requirementId: String(need._id), quantity: 5 }]);
    // On order: the requirement cannot be deleted (409) while the order runs; mark it cancelled directly.
    as(W.manager);
    expect((await call(deleteRequirementRoute as never, {}, { id: W.projectA, reqId: String(need._id) })).status).toBe(409);
    await MaterialRequirement.updateOne({ _id: need._id }, { $set: { status: "cancelled" } });
    as(W.A.admin);
    const response = await call(receiptsRoute, { lines: [{ lineId: order.lines[0]._id, quantity: 5 }] }, { id: order._id });
    expect(response.status, JSON.stringify(response.body)).toBe(201);
    expect(await requirementOf(need._id)).toMatchObject({ status: "cancelled", receivedQty: 0, reservedQty: 0 });
    expect(await expectConsistent(plaster._id)).toEqual({ onHand: 5, reserved: 0 });
    const receipt = await StockMovement.findOne({ materialId: plaster._id, type: "receipt" }).lean<{ requirementId: unknown }>();
    expect(receipt!.requirementId).toBeNull();
  });
});

describe("from shortages", () => {
  it("orders only what is still short: partial orders, partial deliveries, fully ordered, cancelled and consumed requirements", async () => {
    // Manual order of 6 of 10 → 4 left to order.
    const cement = await material("Cement", W.supplierA, 8.5);
    const partOrdered = await requirement(cement._id, 10);
    as(W.manager);
    const manual = await call(createRoute, { supplierId: W.supplierA, projectId: W.projectA, lines: [{ materialId: String(cement._id), requirementId: String(partOrdered._id), quantity: 6 }] });
    expect(manual.status).toBe(201);
    // Same material, a second requirement on the project → its own line on the same draft.
    const cementAgain = await requirement(cement._id, 2);
    // Ordered 5, 2 received (and auto-reserved): reserved 2 + still on order 3 cover the 5 → nothing short.
    const sand = await material("Sand");
    const partReceived = await requirement(sand._id, 5);
    const sandOrder = await sentOrder([{ materialId: String(sand._id), requirementId: String(partReceived._id), quantity: 5 }]);
    as(W.A.admin);
    expect((await call(receiptsRoute, { lines: [{ lineId: sandOrder.lines[0]._id, quantity: 2 }] }, { id: sandOrder._id })).status).toBe(201);
    // Fully ordered.
    const lime = await material("Lime");
    const fullyOrdered = await requirement(lime._id, 3);
    as(W.manager);
    expect((await call(createRoute, { supplierId: W.supplierA, projectId: W.projectA, lines: [{ materialId: String(lime._id), requirementId: String(fullyOrdered._id), quantity: 3 }] })).status).toBe(201);
    // Cancelled and consumed requirements never count.
    const glue = await material("Glue");
    await makeMaterialRequirement({ companyId: W.A.companyId, projectId: W.projectA, materialId: String(glue._id), requiredQty: 9, status: "cancelled", createdBy: W.A.admin.id });
    await makeMaterialRequirement({ companyId: W.A.companyId, projectId: W.projectA, materialId: String(glue._id), requiredQty: 2, consumedQty: 2, status: "consumed", createdBy: W.A.admin.id });
    // A second supplier and a material without supplier.
    const render = await material("Render", supplierA2, 31.4);
    const renderNeed = await requirement(render._id, 1.5);
    const loose = await material("Loose", null);
    const looseNeed = await requirement(loose._id, 7);

    const before = { partOrdered: await requirementOf(partOrdered._id), partReceived: await requirementOf(partReceived._id) };
    expect(requirementShortage(before.partOrdered!)).toBe(4);
    expect(requirementShortage(before.partReceived!)).toBe(0);

    as(W.manager);
    const result = await call(fromShortagesRoute, { projectId: W.projectA });
    expect(result.status, JSON.stringify(result.body)).toBe(201);
    const orders = result.body.items as Order[];
    expect(orders.map((row) => row.supplierId).sort()).toEqual([W.supplierA, supplierA2].sort());
    const first = orders.find((row) => row.supplierId === W.supplierA)!;
    expect(first.lines.map((line) => [line.requirementId, line.materialId, line.quantity])).toEqual([
      [String(partOrdered._id), String(cement._id), 4],
      [String(cementAgain._id), String(cement._id), 2],
    ]);
    expect(orders.find((row) => row.supplierId === supplierA2)!.lines.map((line) => [line.requirementId, line.quantity])).toEqual([[String(renderNeed._id), 1.5]]);
    expect(result.body.unassigned.map((row: { requirementId: string; shortage: number }) => [row.requirementId, row.shortage])).toEqual([[String(looseNeed._id), 7]]);
    expect(await requirementOf(partOrdered._id)).toMatchObject({ orderedQty: 10, status: "ordered" });
    expect(await requirementOf(fullyOrdered._id)).toMatchObject({ orderedQty: 3 });
    expect(await requirementOf(partReceived._id)).toMatchObject({ orderedQty: 5, receivedQty: 2 });

    // Cancelling the generated draft gives the quantities back: they are short again.
    expect((await call(cancelRoute, { reason: "wrong supplier" }, { id: first._id })).status).toBe(200);
    expect(await requirementOf(partOrdered._id)).toMatchObject({ orderedQty: 6 });
    expect(requirementShortage((await requirementOf(cementAgain._id))!)).toBe(2);
  });

  it.each([2, 4])("%i concurrent runs (barrier) order every shortage exactly once (fixed in M06/T2: both runs ordered it)", async (count) => {
    const needs = [];
    for (const [index, supplier] of [W.supplierA, W.supplierA, supplierA2].entries()) {
      const row = await material(`Concurrent ${index}`, supplier);
      needs.push(await requirement(row._id, 3 + index));
    }
    as(W.manager);
    const { gate, open } = barrier();
    const runs = Array.from({ length: count }, async () => {
      await gate;
      return call(fromShortagesRoute, { projectId: W.projectA });
    });
    open();
    const results = await Promise.all(runs);
    // Each supplier's draft is created by exactly one run (runs may split the suppliers); a run that created nothing is 409.
    const statuses = results.map((result) => result.status);
    expect(statuses.every((status) => status === 201 || status === 409), JSON.stringify(results.map((result) => result.body))).toBe(true);
    const drafts = results.flatMap((result) => (result.status === 201 ? (result.body.items as Order[]) : []));
    expect(drafts.map((order) => order.supplierId).sort()).toEqual([W.supplierA, supplierA2].sort());
    for (const result of results.filter((entry) => entry.status === 409)) expect(result.body.message).toBe("__i18n__:purchaseOrders.nothingToOrder");
    expect(await PurchaseOrder.countDocuments({ companyId: W.A.companyId })).toBe(2);
    for (const [index, need] of needs.entries()) {
      expect(await requirementOf(need._id), `requirement ${index}`).toMatchObject({ orderedQty: 3 + index });
    }
    const ordered = await PurchaseOrder.aggregate<{ quantity: number }>([
      { $match: { companyId: W.A.companyId, deletedAt: null, status: { $ne: "cancelled" } } },
      { $unwind: "$lines" },
      { $group: { _id: null, quantity: { $sum: "$lines.quantity" } } },
    ]);
    expect(ordered[0].quantity).toBe(3 + 4 + 5);
  });
});
