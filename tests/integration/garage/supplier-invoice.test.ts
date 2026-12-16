/**
 * Garage sector, phase 5 slice 3 (§19): a supplier invoice scanned from a purchase order through the REAL handlers.
 * - the expense draft is linked to the order, takes its supplier and project, and is queued for the expense OCR;
 * - the order lists its supplier invoices; an unknown or foreign order is refused.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Expense from "@/db/models/Expense";
import PurchaseOrder from "@/db/models/PurchaseOrder";
import { buildCompanyStorageKey } from "@/lib/storage/keys";
import { makeSupplier } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { params, request, type SessionUser, type Tenant } from "../custom-fields/helpers";
import { seedGarageTenant } from "./helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});
const queued: unknown[] = [];
vi.mock("@/lib/expenses/ocr-queue", async (original) => ({ ...(await original<typeof import("@/lib/expenses/ocr-queue")>()), enqueueExpenseDraftOcrJob: vi.fn(async (data: unknown) => void queued.push(data)) }));

import { POST as draftRoute } from "@/app/api/expenses/drafts/route";
import { GET as invoicesRoute } from "@/app/api/purchase-orders/[id]/supplier-invoices/route";

let A: Tenant;
let B: Tenant;
let orderId: string;
let supplierId: string;
const projectId = new mongoose.Types.ObjectId();

const attachment = (tenant: Tenant) => ({
  originalName: "facture-auto-parts.pdf",
  displayName: "facture-auto-parts.pdf",
  mimeType: "application/pdf",
  extension: "pdf",
  sizeBytes: 1200,
  storageKey: buildCompanyStorageKey({ companyId: tenant.companyId, area: "expenses", fileName: "facture.pdf" }),
  url: "https://files.test/facture.pdf",
  checksum: null,
});

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  queued.length = 0;
  A = await seedGarageTenant("Garage Alpha");
  B = await seedGarageTenant("Garage Beta");
  session.user = A.admin;
  supplierId = String((await makeSupplier({ userId: A.admin.id, companyId: A.companyId, fullName: "Auto Parts SA" }))._id);
  const order = await PurchaseOrder.collection.insertOne({ companyId: A.companyId, number: "BC-2026-001", supplierId: new mongoose.Types.ObjectId(supplierId), projectId, status: "sent", lines: [], deletedAt: null, createdAt: new Date() });
  orderId = String(order.insertedId);
});

describe("supplier invoice from a purchase order", () => {
  it("creates a linked expense draft with the order's supplier and project, queued for OCR", async () => {
    const response = await draftRoute(request("/api/expenses/drafts", "POST", { attachment: attachment(A), purchaseOrderId: orderId }));
    expect(response.status, JSON.stringify(await response.clone().json())).toBe(201);
    const body = await response.json();
    expect(body.ocrQueued).toBe(true);
    expect(queued).toHaveLength(1);
    const expense = await Expense.findById(body.expense._id).lean<{ purchaseOrderId: unknown; supplierId: unknown; projectId: string; notes: string; status: string }>();
    expect(String(expense!.purchaseOrderId)).toBe(orderId);
    expect(String(expense!.supplierId)).toBe(supplierId);
    expect(expense!.projectId).toBe(String(projectId));
    expect(expense!).toMatchObject({ notes: "BC-2026-001", status: "draft" });

    const listed = await (await invoicesRoute(request(`/api/purchase-orders/${orderId}/supplier-invoices`), params(orderId))).json();
    expect(listed.items).toEqual([expect.objectContaining({ _id: body.expense._id, status: "draft" })]);
  });

  it("refuses an unknown or foreign purchase order", async () => {
    const unknown = new mongoose.Types.ObjectId().toString();
    expect((await draftRoute(request("/api/expenses/drafts", "POST", { attachment: attachment(A), purchaseOrderId: unknown }))).status).toBe(400);
    session.user = B.admin;
    expect((await draftRoute(request("/api/expenses/drafts", "POST", { attachment: attachment(B), purchaseOrderId: orderId }))).status).toBe(400);
    expect((await invoicesRoute(request(`/api/purchase-orders/${orderId}/supplier-invoices`), params(orderId))).status).toBe(404);
    expect(await Expense.countDocuments({})).toBe(0);
  });
});
