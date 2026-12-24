/**
 * M06/B4 (T2): purchase orders through the REAL route handlers (session mocked) on a real replica set:
 * from-shortages grouping (one draft per default supplier, unassigned materials), numbers allocated once and never
 * reused, lines recomputed server-side, requirement orderedQty in the same transaction (create / edit / delete /
 * cancel / close-short), the approval rule (submitter ≠ approver unless administrator), send (PDF stored + email with
 * the PDF attached, 409 / resend, recipients), the PDF download (302 ≤ 300 s, never the key), receipts partial → full
 * with automatic reservation and idempotent receipt ids, over-delivery rules, ledger caches == replay, notifications
 * (po_pending_approval, po_received, materials_available once), company scoping, money stripping, list index.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import CompanySettings from "@/db/models/CompanySettings";
import Material from "@/db/models/Material";
import MaterialRequirement from "@/db/models/MaterialRequirement";
import Notification from "@/db/models/Notification";
import PurchaseOrder from "@/db/models/PurchaseOrder";
import StockMovement from "@/db/models/StockMovement";
import Supplier from "@/db/models/Supplier";
import { addDays, businessToday } from "@/lib/calendar/view";
import { recomputeStock, recordMovement } from "@/lib/materials/stock-ledger";
import { formatPurchaseOrderNumber } from "@/lib/numbering/purchase-order";
import { getStorageDriver } from "@/lib/storage/driver";
import { getOutbox } from "@/lib/testing/outbox";
import { expectIndexUsed } from "@/tests/setup/index-usage";
import { makeAssignment, makeMaterial, makeMaterialRequirement, makeSupplier } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { request, type SessionUser } from "../custom-fields/helpers";
import { allKeys, buildMaterialsWorld, MONEY_KEYS, overridePermissions, sessionFor, type MaterialsWorld } from "../materials/helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { GET as listRoute, POST as createRoute } from "@/app/api/purchase-orders/route";
import { POST as fromShortagesRoute } from "@/app/api/purchase-orders/from-shortages/route";
import { DELETE as deleteRoute, GET as getRoute, PATCH as patchRoute } from "@/app/api/purchase-orders/[id]/route";
import { POST as submitRoute } from "@/app/api/purchase-orders/[id]/submit/route";
import { POST as approveRoute } from "@/app/api/purchase-orders/[id]/approve/route";
import { POST as rejectRoute } from "@/app/api/purchase-orders/[id]/reject/route";
import { POST as cancelRoute } from "@/app/api/purchase-orders/[id]/cancel/route";
import { POST as sendRoute } from "@/app/api/purchase-orders/[id]/send/route";
import { GET as pdfRoute } from "@/app/api/purchase-orders/[id]/pdf/route";
import { POST as receiptsRoute } from "@/app/api/purchase-orders/[id]/receipts/route";
import { POST as closeShortRoute } from "@/app/api/purchase-orders/[id]/close-short/route";

let W: MaterialsWorld;
let supplierA2: string;
const idParams = (id: string) => ({ params: Promise.resolve({ id }) });
const as = (user: SessionUser) => {
  session.user = user;
};
type Order = {
  _id: string;
  number: string;
  status: string;
  supplierId: string;
  lines: Array<{ _id: string; materialId: string; requirementId: string | null; quantity: number; receivedQty: number; unitPriceExclTax: number; totalExclTax: number }>;
  totalExclTax: number;
  totalVat: number;
  totalInclTax: number;
  hasPdf: boolean;
  pdfUrl: string | null;
  sentTo: string[];
  riskFlags: string[];
  receipts: Array<{ _id: string }>;
};

async function call(handler: (req: never, ctx: never) => Promise<Response>, url: string, method: string, body?: unknown, id?: string) {
  const response = await handler(request(url, method, body) as never, (id ? idParams(id) : undefined) as never);
  return { status: response.status, body: response.status === 302 ? null : await response.json(), headers: response.headers };
}

async function requirementOf(id: string) {
  return MaterialRequirement.findOne({ _id: id }).lean<{ requiredQty: number; reservedQty: number; orderedQty: number; receivedQty: number; status: string }>();
}

async function expectConsistent(materialId: unknown) {
  const row = await Material.findOne({ _id: materialId }).lean<{ stockOnHand: number; stockReserved: number }>();
  expect({ onHand: row!.stockOnHand, reserved: row!.stockReserved }).toEqual(await recomputeStock(W.A.companyId, String(materialId)));
}

/** A material of A with a default supplier, plus a requirement on projectA. */
async function materialWithRequirement(requiredQty: number, extra: { supplier?: string | null; price?: number; neededBy?: Date | null } = {}) {
  const material = await makeMaterial({ companyId: W.A.companyId, name: `Material ${new mongoose.Types.ObjectId()}`, unit: "m²", purchasePriceExclTax: extra.price ?? 4.15, defaultSupplierId: extra.supplier === undefined ? W.supplierA : extra.supplier });
  const requirement = await makeMaterialRequirement({ companyId: W.A.companyId, projectId: W.projectA, materialId: material._id, requiredQty, neededBy: extra.neededBy ?? null, createdBy: W.A.admin.id });
  return { material, requirement };
}

async function draftFor(lines: Array<Record<string, unknown>>, extra: Record<string, unknown> = {}, user: SessionUser = W.manager): Promise<Order> {
  as(user);
  const created = await call(createRoute, "/api/purchase-orders", "POST", { supplierId: W.supplierA, projectId: W.projectA, deliveryTarget: "depot", lines, ...extra });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  return created.body.item;
}

/** draft → submitted by the manager → approved by the administrator → sent (emailed). */
async function sentOrder(lines: Array<Record<string, unknown>>, extra: Record<string, unknown> = {}): Promise<Order> {
  const order = await draftFor(lines, extra);
  as(W.manager);
  expect((await call(submitRoute, "/x", "POST", {}, order._id)).status).toBe(200);
  as(W.A.admin);
  expect((await call(approveRoute, "/x", "POST", {}, order._id)).status).toBe(200);
  const sent = await call(sendRoute, "/x", "POST", { recipients: ["orders@supplier.test"] }, order._id);
  expect(sent.status, JSON.stringify(sent.body)).toBe(200);
  return sent.body.item;
}

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  W = await buildMaterialsWorld();
  supplierA2 = String((await makeSupplier({ userId: W.A.admin.id, companyId: W.A.companyId, fullName: "Alpha Plaster Co" }))._id);
  session.user = W.A.admin;
});

describe("from shortages", () => {
  it("one draft per default supplier with the shortage quantities; materials without supplier are listed; orderedQty updated", async () => {
    const cement = await materialWithRequirement(20, { price: 8.5 });
    await recordMovement({ companyId: W.A.companyId, materialId: cement.material._id, type: "receipt", quantity: 5, userId: W.A.admin.id });
    await recordMovement({ companyId: W.A.companyId, materialId: cement.material._id, requirementId: cement.requirement._id, type: "reservation", quantity: 5, userId: W.A.admin.id });
    const sand = await materialWithRequirement(3, { price: 32.4 });
    const plaster = await materialWithRequirement(40, { supplier: supplierA2 });
    const render = await materialWithRequirement(7, { supplier: null });
    const foreignSupplier = await materialWithRequirement(2, { supplier: W.supplierB });
    const covered = await materialWithRequirement(1);
    await recordMovement({ companyId: W.A.companyId, materialId: covered.material._id, type: "receipt", quantity: 1, userId: W.A.admin.id });
    await recordMovement({ companyId: W.A.companyId, materialId: covered.material._id, requirementId: covered.requirement._id, type: "reservation", quantity: 1, userId: W.A.admin.id });

    as(W.manager);
    const result = await call(fromShortagesRoute, "/x", "POST", { projectId: W.projectA });
    expect(result.status, JSON.stringify(result.body)).toBe(201);
    const items = result.body.items as Order[];
    expect(items).toHaveLength(2);
    const bySupplier = new Map(items.map((order) => [order.supplierId, order]));
    const first = bySupplier.get(W.supplierA)!;
    expect(first.status).toBe("draft");
    expect(first.lines.map((line) => [line.requirementId, line.quantity, line.unitPriceExclTax])).toEqual([
      [String(cement.requirement._id), 15, 8.5],
      [String(sand.requirement._id), 3, 32.4],
    ]);
    expect(first.totalExclTax).toBe(224.7);
    expect(bySupplier.get(supplierA2)!.lines.map((line) => [line.requirementId, line.quantity])).toEqual([[String(plaster.requirement._id), 40]]);
    expect(new Set(items.map((order) => order.number))).toEqual(new Set([formatPurchaseOrderNumber(new Date(), 1), formatPurchaseOrderNumber(new Date(), 2)]));
    expect(result.body.unassigned.map((row: { requirementId: string; shortage: number }) => [row.requirementId, row.shortage]).sort()).toEqual(
      [[String(render.requirement._id), 7], [String(foreignSupplier.requirement._id), 2]].sort()
    );
    expect(await requirementOf(String(cement.requirement._id))).toMatchObject({ orderedQty: 15, reservedQty: 5, status: "ordered" });
    expect(await requirementOf(String(plaster.requirement._id))).toMatchObject({ orderedQty: 40, status: "ordered" });

    // Again: the ordered quantities are no longer short; only the unassigned remain.
    const again = await call(fromShortagesRoute, "/x", "POST", { projectId: W.projectA });
    expect(again.status).toBe(201);
    expect(again.body.items).toEqual([]);
    expect(again.body.unassigned).toHaveLength(2);
    const none = await call(fromShortagesRoute, "/x", "POST", { projectId: W.projectA, requirementIds: [String(covered.requirement._id)] });
    expect(none.status).toBe(409);
    expect(none.body.message).toBe("__i18n__:purchaseOrders.nothingToOrder");
  });

  it("references: another company's / unreachable project → 400 projectId; a requirement of another project → 400 requirementIds.<i>", async () => {
    const elsewhere = await makeMaterialRequirement({ companyId: W.A.companyId, projectId: W.otherProjectA, materialId: (await makeMaterial({ companyId: W.A.companyId, name: "x" }))._id, requiredQty: 1, createdBy: W.A.admin.id });
    as(W.A.admin);
    const project = await call(fromShortagesRoute, "/x", "POST", { projectId: W.projectB });
    expect(project.status).toBe(400);
    expect(project.body.errors[0].field).toBe("projectId");
    const requirement = await call(fromShortagesRoute, "/x", "POST", { projectId: W.projectA, requirementIds: [String(elsewhere._id)] });
    expect(requirement.body.errors[0].field).toBe("requirementIds.0");
    expect(await PurchaseOrder.countDocuments({})).toBe(0);
  });
});

describe("create / edit / delete", () => {
  it("lines are recomputed server-side from the material (price, VAT, unit); client totals ignored; numbers never reused", async () => {
    const { material, requirement } = await materialWithRequirement(10, { price: 4.15 });
    const order = await draftFor([{ materialId: String(material._id), requirementId: String(requirement._id), quantity: 4, totalExclTax: 1, receivedQty: 4 }], { totalExclTax: 999, status: "sent", number: "HACK-1" });
    expect(order).toMatchObject({ status: "draft", number: formatPurchaseOrderNumber(new Date(), 1), totalExclTax: 16.6, totalVat: 2.82, totalInclTax: 19.42 });
    expect(order.lines[0]).toMatchObject({ quantity: 4, receivedQty: 0, unitPriceExclTax: 4.15, totalExclTax: 16.6 });
    expect(await requirementOf(String(requirement._id))).toMatchObject({ orderedQty: 4, status: "ordered" });

    as(W.manager);
    const patched = await call(patchRoute, "/x", "PATCH", { lines: [{ materialId: String(material._id), requirementId: String(requirement._id), quantity: 6, unitPriceExclTax: 4 }], expectedDeliveryDate: "2031-03-01" }, order._id);
    expect(patched.status).toBe(200);
    expect(patched.body.item).toMatchObject({ totalExclTax: 24, expectedDeliveryDate: "2031-03-01" });
    expect(await requirementOf(String(requirement._id))).toMatchObject({ orderedQty: 6 });

    const deleted = await call(deleteRoute, "/x", "DELETE", undefined, order._id);
    expect(deleted.status).toBe(200);
    expect(await requirementOf(String(requirement._id))).toMatchObject({ orderedQty: 0, status: "open" });
    expect((await call(getRoute, "/x", "GET", undefined, order._id)).status).toBe(404);
    const next = await draftFor([{ materialId: String(material._id), quantity: 1 }]);
    expect(next.number).toBe(formatPurchaseOrderNumber(new Date(), 2));
  });

  it("references are checked per line (400 with the path); another company's order → 404 on every route", async () => {
    const { material } = await materialWithRequirement(1);
    const elsewhere = await makeMaterialRequirement({ companyId: W.A.companyId, projectId: W.otherProjectA, materialId: material._id, requiredQty: 1, createdBy: W.A.admin.id });
    const other = await makeMaterial({ companyId: W.A.companyId, name: "Other" });
    const otherRequirement = await makeMaterialRequirement({ companyId: W.A.companyId, projectId: W.projectA, materialId: other._id, requiredQty: 1, createdBy: W.A.admin.id });
    const betaMaterial = await makeMaterial({ companyId: W.B.companyId, name: "Beta" });
    as(W.A.admin);
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ supplierId: W.supplierB, projectId: W.projectA, lines: [{ materialId: String(material._id), quantity: 1 }] }, "supplierId"],
      [{ supplierId: W.supplierA, projectId: W.projectB, lines: [{ materialId: String(material._id), quantity: 1 }] }, "projectId"],
      [{ supplierId: W.supplierA, lines: [{ materialId: String(betaMaterial._id), quantity: 1 }] }, "lines.0.materialId"],
      [{ supplierId: W.supplierA, projectId: W.projectA, lines: [{ materialId: String(material._id), quantity: 1 }, { materialId: String(material._id), requirementId: String(elsewhere._id), quantity: 1 }] }, "lines.1.requirementId"],
      [{ supplierId: W.supplierA, projectId: W.projectA, lines: [{ materialId: String(material._id), requirementId: String(otherRequirement._id), quantity: 1 }] }, "lines.0.requirementId"],
      [{ supplierId: W.supplierA, lines: [{ materialId: String(material._id), requirementId: String(otherRequirement._id), quantity: 1 }] }, "lines.0.requirementId"],
      [{ supplierId: W.supplierA, lines: [{ materialId: String(material._id), quantity: 1.2345 }] }, "lines.0.quantity"],
      [{ supplierId: W.supplierA, lines: [] }, "lines"],
    ];
    for (const [body, field] of cases) {
      const response = await call(createRoute, "/x", "POST", body);
      expect(response.status, field).toBe(400);
      expect(response.body.errors.map((error: { field: string }) => error.field)).toContain(field);
    }
    expect(await PurchaseOrder.countDocuments({})).toBe(0);

    const order = await draftFor([{ materialId: String(material._id), quantity: 1 }]);
    as(W.B.admin);
    expect((await call(getRoute, "/x", "GET", undefined, order._id)).status).toBe(404);
    expect((await call(patchRoute, "/x", "PATCH", { notes: "x" }, order._id)).status).toBe(404);
    expect((await call(submitRoute, "/x", "POST", {}, order._id)).status).toBe(404);
    expect((await call(cancelRoute, "/x", "POST", { reason: "x" }, order._id)).status).toBe(404);
    expect((await call(pdfRoute, "/x", "GET", undefined, order._id)).status).toBe(404);
    expect((await call(receiptsRoute, "/x", "POST", { lines: [{ lineId: order.lines[0]._id, quantity: 1 }] }, order._id)).status).toBe(404);
  });
});

describe("approval", () => {
  it("submit notifies the managers except the submitter; the submitting manager cannot approve; another manager can; reject needs a reason", async () => {
    const { material } = await materialWithRequirement(1);
    const order = await draftFor([{ materialId: String(material._id), quantity: 2 }]);
    as(W.manager);
    const submitted = await call(submitRoute, "/x", "POST", {}, order._id);
    expect(submitted.body.item).toMatchObject({ status: "pending_approval", submittedBy: { _id: W.manager.id } });
    const notified = await Notification.find({ companyId: W.A.companyId, type: "po_pending_approval", entityId: order._id }).lean<Array<{ userId: unknown; link: string }>>();
    expect(notified.map((row) => String(row.userId)).sort()).toEqual([W.A.admin.id, W.secondManager.id].sort());
    expect(notified[0].link).toBe(`/purchase-orders/${order._id}`);
    expect((await call(submitRoute, "/x", "POST", {}, order._id)).status).toBe(409);
    expect((await call(patchRoute, "/x", "PATCH", { notes: "late" }, order._id)).status).toBe(409);

    const self = await call(approveRoute, "/x", "POST", {}, order._id);
    expect(self.status).toBe(403);
    expect(self.body.message).toBe("__i18n__:purchaseOrders.approverIsRequester");
    as(W.secondManager);
    expect((await call(rejectRoute, "/x", "POST", {}, order._id)).status).toBe(400);
    const rejected = await call(rejectRoute, "/x", "POST", { reason: "Wrong supplier" }, order._id);
    expect(rejected.body.item).toMatchObject({ status: "draft", rejectedReason: "Wrong supplier" });
    as(W.manager);
    await call(submitRoute, "/x", "POST", {}, order._id);
    as(W.secondManager);
    const approved = await call(approveRoute, "/x", "POST", {}, order._id);
    expect(approved.body.item).toMatchObject({ status: "approved", approvedBy: { _id: W.secondManager.id }, rejectedReason: null });
    expect((await call(approveRoute, "/x", "POST", {}, order._id)).status).toBe(409);
  });

  it("an administrator may approve an order they submitted", async () => {
    const { material } = await materialWithRequirement(1);
    const order = await draftFor([{ materialId: String(material._id), quantity: 1 }], {}, W.A.admin);
    as(W.A.admin);
    await call(submitRoute, "/x", "POST", {}, order._id);
    expect((await call(approveRoute, "/x", "POST", {}, order._id)).body.item.status).toBe("approved");
  });

  it("cancel: approved → cancelled (orderedQty back, number kept); sent with a delivery → 409 hasReceipts", async () => {
    const { material, requirement } = await materialWithRequirement(5);
    const order = await draftFor([{ materialId: String(material._id), requirementId: String(requirement._id), quantity: 5 }]);
    as(W.manager);
    await call(submitRoute, "/x", "POST", {}, order._id);
    as(W.A.admin);
    await call(approveRoute, "/x", "POST", {}, order._id);
    expect((await call(cancelRoute, "/x", "POST", {}, order._id)).status).toBe(400);
    const cancelled = await call(cancelRoute, "/x", "POST", { reason: "Project postponed" }, order._id);
    expect(cancelled.body.item).toMatchObject({ status: "cancelled", cancelReason: "Project postponed", number: order.number });
    expect(await requirementOf(String(requirement._id))).toMatchObject({ orderedQty: 0, status: "open" });
    expect((await call(cancelRoute, "/x", "POST", { reason: "again" }, order._id)).status).toBe(409);

    const sent = await sentOrder([{ materialId: String(material._id), quantity: 2 }]);
    await call(receiptsRoute, "/x", "POST", { lines: [{ lineId: sent.lines[0]._id, quantity: 1 }] }, sent._id);
    const refused = await call(cancelRoute, "/x", "POST", { reason: "x" }, sent._id);
    expect(refused.status).toBe(409);
    expect(refused.body.message).toBe("__i18n__:purchaseOrders.hasReceipts");
  });
});

describe("send + PDF", () => {
  it("approved → sent: PDF stored, emailed with the PDF attached (> 1 KB) to the supplier by default; 409 unless resend", async () => {
    const supplier = await makeSupplier({ userId: W.A.admin.id, companyId: W.A.companyId, fullName: "Mail Supplier" });
    const { material } = await materialWithRequirement(1);
    const order = await draftFor([{ materialId: String(material._id), quantity: 3 }], { supplierId: String(supplier._id), expectedDeliveryDate: addDays(businessToday(new Date()), 3) });
    as(W.manager);
    await call(submitRoute, "/x", "POST", {}, order._id);
    as(W.A.admin);
    expect((await call(sendRoute, "/x", "POST", {}, order._id)).status).toBe(409);
    await call(approveRoute, "/x", "POST", {}, order._id);
    const before = getOutbox().length;
    const sent = await call(sendRoute, "/x", "POST", { message: "Merci de livrer avant 8h." }, order._id);
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    expect(sent.body.item).toMatchObject({ status: "sent", sentTo: [String(supplier.email)], hasPdf: true, pdfUrl: `/api/purchase-orders/${order._id}/pdf` });
    expect(JSON.stringify(sent.body)).not.toContain("companies/");
    const mail = getOutbox().slice(before).find((entry) => entry.subject?.includes(order.number));
    expect(mail).toBeDefined();
    expect(mail!.to).toEqual([String(supplier.email)]);
    expect(mail!.text).toContain("Merci de livrer avant 8h.");
    expect(mail!.attachments).toEqual([expect.objectContaining({ filename: `${order.number}.pdf`, contentType: "application/pdf" })]);
    expect(mail!.attachments[0].size).toBeGreaterThan(1024);
    const stored = await PurchaseOrder.findOne({ _id: order._id }).lean<{ pdfStorageKey: string }>();
    expect(stored!.pdfStorageKey).toBe(`companies/${String(W.A.companyId)}/purchase-orders/${order._id}/${order.number}.pdf`);
    const chunks: Buffer[] = [];
    for await (const chunk of await getStorageDriver().getObjectStream(stored!.pdfStorageKey)) chunks.push(Buffer.from(chunk as Uint8Array));
    expect(Buffer.concat(chunks).subarray(0, 5).toString()).toBe("%PDF-");

    const again = await call(sendRoute, "/x", "POST", {}, order._id);
    expect(again.status).toBe(409);
    expect(again.body.message).toBe("__i18n__:purchaseOrders.alreadySent");
    const resent = await call(sendRoute, "/x", "POST", { resend: true, recipients: ["Buyer@Supplier.test"] }, order._id);
    expect(resent.body.item.sentTo).toEqual(["buyer@supplier.test"]);
    expect(getOutbox().slice(before).filter((entry) => entry.subject?.includes(order.number))).toHaveLength(2);

    const download = await call(pdfRoute, "/x", "GET", undefined, order._id);
    expect(download.status).toBe(302);
    const location = new URL(String(download.headers.get("location")), "http://localhost");
    expect(Number(location.searchParams.get("expires")) - Math.floor(Date.now() / 1000)).toBeLessThanOrEqual(300);
    as(W.secretary);
    expect((await call(pdfRoute, "/x", "GET", undefined, order._id)).status).toBe(302);
  });

  it("no recipient at all → 400 recipients and the order stays approved; no PDF yet → 404", async () => {
    const supplier = await makeSupplier({ userId: W.A.admin.id, companyId: W.A.companyId, fullName: "No Mail" });
    await Supplier.updateOne({ _id: supplier._id }, { $set: { email: "" } });
    const { material } = await materialWithRequirement(1);
    const order = await draftFor([{ materialId: String(material._id), quantity: 1 }], { supplierId: String(supplier._id) });
    as(W.manager);
    await call(submitRoute, "/x", "POST", {}, order._id);
    as(W.A.admin);
    await call(approveRoute, "/x", "POST", {}, order._id);
    const refused = await call(sendRoute, "/x", "POST", {}, order._id);
    expect(refused.status).toBe(400);
    expect(refused.body.errors[0].field).toBe("recipients");
    expect((await call(getRoute, "/x", "GET", undefined, order._id)).body.item.status).toBe("approved");
    const missing = await call(pdfRoute, "/x", "GET", undefined, order._id);
    expect(missing.status).toBe(404);
    expect(missing.body.message).toBe("__i18n__:purchaseOrders.pdfNotFound");
    expect((await call(sendRoute, "/x", "POST", { recipients: ["not-an-email"] }, order._id)).body.errors[0].field).toBe("recipients.0");
  });
});

describe("receipts", () => {
  it("partial → full: ledger receipts + automatic reservation, requirement available, notifications once, caches == replay, idempotent receipt id", async () => {
    const assignedSupervisor = await sessionFor(W.A, "standard_user");
    const today = businessToday(new Date());
    await makeAssignment({ companyId: W.A.companyId, projectId: W.projectA, userId: assignedSupervisor.id, createdBy: W.A.admin.id, startDate: today, endDate: addDays(today, 2), role: "supervisor" });
    const { material, requirement } = await materialWithRequirement(40, { price: 4.15 });
    const order = await sentOrder([{ materialId: String(material._id), requirementId: String(requirement._id), quantity: 40 }]);
    const lineId = order.lines[0]._id;
    const receiptId = String(new mongoose.Types.ObjectId());

    as(W.A.admin);
    const first = await call(receiptsRoute, "/x", "POST", { receiptId, lines: [{ lineId, quantity: 15 }], note: "BL 4711" }, order._id);
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    expect(first.body.item).toMatchObject({ status: "partially_received", lines: [{ receivedQty: 15 }], receipts: [{ _id: receiptId, note: "BL 4711", lines: [{ lineId, quantity: 15 }] }] });
    expect(await requirementOf(String(requirement._id))).toMatchObject({ receivedQty: 15, reservedQty: 15, orderedQty: 40, status: "partially_received" });
    const receipt = await StockMovement.findOne({ type: "receipt", materialId: material._id }).lean<{ idempotencyKey: string; unitCostExclTax: number; purchaseOrderLineId: unknown; projectId: unknown }>();
    expect(receipt).toMatchObject({ idempotencyKey: `${receiptId}:${lineId}`, unitCostExclTax: 4.15 });
    expect(String(receipt!.purchaseOrderLineId)).toBe(lineId);
    expect(String(receipt!.projectId)).toBe(W.projectA);

    const duplicate = await call(receiptsRoute, "/x", "POST", { receiptId, lines: [{ lineId, quantity: 15 }] }, order._id);
    expect(duplicate.status).toBe(200);
    expect(duplicate.body.item.receipts).toHaveLength(1);
    expect(await StockMovement.countDocuments({ materialId: material._id })).toBe(2);

    const rest = await call(receiptsRoute, "/x", "POST", { lines: [{ lineId, quantity: 25 }] }, order._id);
    expect(rest.body.item).toMatchObject({ status: "received", lines: [{ receivedQty: 40 }] });
    expect(rest.body.item.receipts).toHaveLength(2);
    expect(await requirementOf(String(requirement._id))).toMatchObject({ receivedQty: 40, reservedQty: 40, status: "available" });
    await expectConsistent(material._id);
    expect(await Material.findOne({ _id: material._id }).lean()).toMatchObject({ stockOnHand: 40, stockReserved: 40 });

    const available = await Notification.find({ companyId: W.A.companyId, type: "materials_available" }).lean<Array<{ userId: unknown; link: string }>>();
    expect(available.map((row) => String(row.userId)).sort()).toEqual([W.manager.id, assignedSupervisor.id].sort());
    expect(available[0].link).toBe(`/projects/${W.projectA}?tab=materials`);
    const received = await Notification.find({ companyId: W.A.companyId, type: "po_received", entityId: order._id }).lean<Array<{ userId: unknown }>>();
    expect(received.map((row) => String(row.userId))).toEqual([W.manager.id, W.manager.id]);

    expect((await call(receiptsRoute, "/x", "POST", { lines: [{ lineId, quantity: 1 }] }, order._id)).status).toBe(409);
  });

  it("over-delivery: 400 on the line quantity; allowed with allowOverDelivery AND purchaseOrders:manage only", async () => {
    const { material, requirement } = await materialWithRequirement(5);
    const order = await sentOrder([{ materialId: String(material._id), requirementId: String(requirement._id), quantity: 5 }]);
    const lineId = order.lines[0]._id;
    as(W.A.admin);
    const over = await call(receiptsRoute, "/x", "POST", { lines: [{ lineId, quantity: 5.001 }] }, order._id);
    expect(over.status).toBe(400);
    expect(over.body.errors[0]).toMatchObject({ field: "lines.0.quantity", message: "__i18n__:purchaseOrders.overDelivery" });
    await overridePermissions(W.A, "manager", "purchaseOrders", { canView: true, canCreate: true, canEdit: true });
    as(W.manager);
    expect((await call(receiptsRoute, "/x", "POST", { allowOverDelivery: true, lines: [{ lineId, quantity: 6 }] }, order._id)).status).toBe(400);
    as(W.A.admin);
    const allowed = await call(receiptsRoute, "/x", "POST", { allowOverDelivery: true, lines: [{ lineId, quantity: 6 }] }, order._id);
    expect(allowed.status).toBe(201);
    expect(allowed.body.item).toMatchObject({ status: "received", lines: [{ receivedQty: 6 }] });
    // Auto-reservation never exceeds the requirement's need: 5 of the 6 received.
    expect(await requirementOf(String(requirement._id))).toMatchObject({ receivedQty: 6, reservedQty: 5, status: "available" });
    await expectConsistent(material._id);
  });

  it("unknown / duplicated lines → 400; autoReserveOnReceipt off → stock received but not reserved", async () => {
    await CompanySettings.updateOne({ companyId: W.A.companyId }, { $set: { "materials.autoReserveOnReceipt": false } }, { upsert: true });
    const { material, requirement } = await materialWithRequirement(3);
    const order = await sentOrder([{ materialId: String(material._id), requirementId: String(requirement._id), quantity: 3 }]);
    const lineId = order.lines[0]._id;
    as(W.A.admin);
    expect((await call(receiptsRoute, "/x", "POST", { lines: [{ lineId: String(new mongoose.Types.ObjectId()), quantity: 1 }] }, order._id)).body.errors[0].field).toBe("lines.0.lineId");
    expect((await call(receiptsRoute, "/x", "POST", { lines: [{ lineId, quantity: 1 }, { lineId, quantity: 1 }] }, order._id)).body.errors[0].field).toBe("lines.1.lineId");
    expect((await call(receiptsRoute, "/x", "POST", { lines: [{ lineId, quantity: 1 }], deliveryNoteMediaId: String(new mongoose.Types.ObjectId()) }, order._id)).body.errors[0].field).toBe("deliveryNoteMediaId");
    const received = await call(receiptsRoute, "/x", "POST", { lines: [{ lineId, quantity: 3 }] }, order._id);
    expect(received.status).toBe(201);
    expect(await requirementOf(String(requirement._id))).toMatchObject({ receivedQty: 3, reservedQty: 0, status: "open" });
    expect(await Material.findOne({ _id: material._id }).lean()).toMatchObject({ stockOnHand: 3, stockReserved: 0 });
    expect(await Notification.countDocuments({ type: "materials_available" })).toBe(0);
  });

  it("close-short: received + short_delivery, the missing quantity becomes a shortage again, managers told once", async () => {
    const { material, requirement } = await materialWithRequirement(10);
    const order = await sentOrder([{ materialId: String(material._id), requirementId: String(requirement._id), quantity: 10 }]);
    as(W.A.admin);
    await call(receiptsRoute, "/x", "POST", { lines: [{ lineId: order.lines[0]._id, quantity: 4 }] }, order._id);
    as(W.secretary);
    expect((await call(closeShortRoute, "/x", "POST", { reason: "x" }, order._id)).status).toBe(403);
    as(W.A.admin);
    expect((await call(closeShortRoute, "/x", "POST", {}, order._id)).status).toBe(400);
    const closed = await call(closeShortRoute, "/x", "POST", { reason: "Supplier out of stock" }, order._id);
    expect(closed.status).toBe(200);
    expect(closed.body.item).toMatchObject({ status: "received", riskFlags: ["short_delivery"] });
    expect(await requirementOf(String(requirement._id))).toMatchObject({ orderedQty: 4, receivedQty: 4, reservedQty: 4, status: "partially_reserved" });
    const risks = await Notification.find({ type: "delivery_risk", entityId: order._id }).lean<Array<{ userId: unknown; message: string }>>();
    expect(risks.map((row) => String(row.userId)).sort()).toEqual([W.A.admin.id, W.manager.id, W.secondManager.id].sort());
    expect((await call(closeShortRoute, "/x", "POST", { reason: "again" }, order._id)).status).toBe(409);
    // Ordering the shortage again works.
    const again = await call(fromShortagesRoute, "/x", "POST", { projectId: W.projectA, requirementIds: [String(requirement._id)] });
    expect(again.body.items[0].lines[0]).toMatchObject({ requirementId: String(requirement._id), quantity: 6 });
  });
});

describe("list, money, indexes", () => {
  it("filters + pagination; secretary (view, no cost right) gets no money key; the list sort is index-served", async () => {
    const { material } = await materialWithRequirement(1);
    const a = await draftFor([{ materialId: String(material._id), quantity: 1 }]);
    const b = await draftFor([{ materialId: String(material._id), quantity: 2 }], { supplierId: supplierA2 });
    as(W.A.admin);
    const all = await call(listRoute, "/api/purchase-orders?limit=1", "GET");
    expect(all.body.items.map((row: Order) => row._id)).toEqual([b._id]);
    expect(all.body.pagination).toEqual({ page: 1, limit: 1, total: 2, totalPages: 2 });
    expect((await call(listRoute, `/api/purchase-orders?supplierId=${supplierA2}`, "GET")).body.items.map((row: Order) => row._id)).toEqual([b._id]);
    expect((await call(listRoute, "/api/purchase-orders?status=sent", "GET")).body.items).toEqual([]);
    expect((await call(listRoute, "/api/purchase-orders?limit=500", "GET")).body.pagination.limit).toBe(100);
    expect((await call(listRoute, "/api/purchase-orders?status=lost", "GET")).status).toBe(400);
    as(W.secretary);
    for (const payload of [(await call(listRoute, "/api/purchase-orders", "GET")).body, (await call(getRoute, "/x", "GET", undefined, a._id)).body]) {
      expect([...allKeys(payload)].filter((key) => MONEY_KEYS.includes(key))).toEqual([]);
    }
    expect((await call(createRoute, "/x", "POST", { supplierId: W.supplierA, lines: [{ materialId: String(material._id), quantity: 1 }] })).status).toBe(403);
    as(W.technician);
    expect((await call(listRoute, "/api/purchase-orders", "GET")).status).toBe(403);
    const plan = await expectIndexUsed(PurchaseOrder, { companyId: W.A.companyId, deletedAt: null }, { createdAt: -1, _id: -1 });
    expect(plan.stages).not.toContain("SORT");
  });

  it("a field-staff role given purchase-order rights only reaches orders without a project or on its projects", async () => {
    await overridePermissions(W.A, "technician", "purchaseOrders", { canView: true });
    const { material } = await materialWithRequirement(1);
    const mine = await draftFor([{ materialId: String(material._id), quantity: 1 }]);
    const other = await draftFor([{ materialId: String(material._id), quantity: 1 }], { projectId: W.otherProjectA });
    const loose = await draftFor([{ materialId: String(material._id), quantity: 1 }], { projectId: null });
    as(W.technician);
    const listed = await call(listRoute, "/api/purchase-orders", "GET");
    expect(listed.body.items.map((row: Order) => row._id).sort()).toEqual([mine._id, loose._id].sort());
    expect((await call(getRoute, "/x", "GET", undefined, other._id)).status).toBe(404);
  });
});
