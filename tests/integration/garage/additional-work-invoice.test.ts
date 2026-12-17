/**
 * Garage sector, phase 2 slice 5 (automotive requirements §8): accepted additional work → its invoice, once.
 * - accepted amendment → invoice with the amendment's lines (cents), the order's customer, vehicle and projectId;
 * - a second (or concurrent) call is refused with the existing invoice id; deleting the invoice frees the amendment;
 * - draft / sent / refused work is never billable; a trade with work items (construction) is refused;
 * - another company gets 404, a technician (no invoices:create) 403.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Amendment from "@/db/models/Amendment";
import Company from "@/db/models/Company";
import Invoice from "@/db/models/Invoice";
import Vehicle from "@/db/models/Vehicle";
import { makeClient } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { request, type SessionUser, type Tenant } from "../custom-fields/helpers";
import { seedGarageTenant } from "./helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { DELETE as deleteInvoiceRoute } from "@/app/api/invoices/[id]/route";
import { POST as invoiceRoute } from "@/app/api/projects/[id]/amendments/[amendmentId]/invoice/route";
import { GET as amendmentRoute } from "@/app/api/projects/[id]/amendments/[amendmentId]/route";
import { POST as createProjectRoute } from "@/app/api/projects/route";

let A: Tenant;
let martin: string;
let clio: string;
let orderId: string;
let sequence = 0;

const ctx = (amendmentId: string, id = orderId) => ({ params: Promise.resolve({ id, amendmentId }) });
const invoice = (amendmentId: string, id = orderId) => invoiceRoute(request(`/api/projects/${id}/amendments/${amendmentId}/invoice`, "POST", {}), ctx(amendmentId, id));

async function seedAmendment(status: string, lines?: Array<Record<string, unknown>>) {
  const row = await Amendment.create({
    companyId: A.companyId,
    projectId: new mongoose.Types.ObjectId(orderId),
    number: `AVN-2026-${String(++sequence).padStart(3, "0")}`,
    title: "Plaquettes arrière",
    status,
    lines: lines ?? [
      { action: "add", description: "Plaquettes de frein arrière", unit: "u", quantityDelta: 1, unitPriceExclTax: 8500, vatRate: 17, totalExclTax: 8500, vatAmount: 1445, totalInclTax: 9945 },
      { action: "add", description: "Main d'œuvre", unit: "h", quantityDelta: 1.5, unitPriceExclTax: 7000, vatRate: 17, totalExclTax: 10500, vatAmount: 1785, totalInclTax: 12285 },
    ],
    totals: { netExclTax: 19000, vat: 3230, netInclTax: 22230 },
    createdBy: new mongoose.Types.ObjectId(A.admin.id),
  });
  return String(row._id);
}

beforeAll(async () => {
  await startMongo();
  await Promise.all([Invoice.init(), Amendment.init()]);
});
afterAll(async () => {
  await stopMongo();
});
beforeEach(async () => {
  await clearDb();
  A = await seedGarageTenant("Garage Alpha");
  await Invoice.init();
  martin = String((await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "Jean Martin", email: "jean.martin@client.test" }))._id);
  clio = String(
    (await Vehicle.create({ companyId: A.companyId, clientId: martin, plate: "AB-123-CD", plateKey: "AB123CD", make: "Renault", model: "Clio", mileageKm: 40000, createdBy: new mongoose.Types.ObjectId(A.admin.id) }))._id
  );
  session.user = A.admin;
  const created = await createProjectRoute(request("/api/projects", "POST", { name: "Freins", clientId: martin, vehicleId: clio }));
  expect(created.status, JSON.stringify(await created.clone().json())).toBe(201);
  orderId = (await created.json()).item._id;
});

describe("invoicing accepted additional work", () => {
  it("creates the invoice from the amendment lines with the order's customer and vehicle, once", async () => {
    const amendmentId = await seedAmendment("accepted");
    const response = await invoice(amendmentId);
    expect(response.status, JSON.stringify(await response.clone().json())).toBe(201);
    const { invoiceId, invoiceNumber } = (await response.json()).item;
    expect(invoiceNumber).toBeTruthy();

    const stored = await Invoice.findOne({ _id: invoiceId, companyId: A.companyId }).lean<Record<string, unknown> & { lineItems: Array<Record<string, unknown>> }>();
    expect(String(stored!.clientId)).toBe(martin);
    expect(String(stored!.projectId)).toBe(orderId);
    expect(String(stored!.vehicleId)).toBe(clio);
    expect(String(stored!.amendmentId)).toBe(amendmentId);
    expect(stored!.subject).toContain("Plaquettes arrière");
    expect(stored!.lineItems.map((line) => [line.name, line.quantity, line.totalExcludingTax])).toEqual([
      ["Plaquettes de frein arrière", 1, 8500],
      ["Main d'œuvre", 1.5, 10500],
    ]);
    expect(stored!.totalExcludingTax).toBe(19000);
    expect(stored!.totalIncludingTax).toBe(22230);

    const view = (await (await amendmentRoute(request(`/api/projects/${orderId}/amendments/${amendmentId}`), ctx(amendmentId))).json()).item;
    expect(view.invoiceId).toBe(invoiceId);

    const again = await invoice(amendmentId);
    expect(again.status).toBe(409);
    expect((await again.json()).details).toEqual({ invoiceId });
    expect(await Invoice.countDocuments({ companyId: A.companyId })).toBe(1);

    // Client report 17 Dec 2026 (I8): an issued (numbered) invoice is never deleted; it stays linked to the amendment
    // and is corrected by a credit note.
    const deleted = await deleteInvoiceRoute(request(`/api/invoices/${invoiceId}`, "DELETE"), { params: Promise.resolve({ id: invoiceId }) });
    expect(deleted.status).toBe(409);
    expect(String((await Amendment.findOne({ _id: amendmentId, companyId: A.companyId }).lean<{ invoiceId: unknown }>())!.invoiceId)).toBe(invoiceId);
  });

  it("two concurrent calls create one invoice", async () => {
    const amendmentId = await seedAmendment("accepted");
    const statuses = (await Promise.all([invoice(amendmentId), invoice(amendmentId)])).map((response) => response.status).sort();
    expect(statuses).toEqual([201, 409]);
    expect(await Invoice.countDocuments({ companyId: A.companyId, amendmentId: new mongoose.Types.ObjectId(amendmentId) })).toBe(1);
  });

  it("never bills unapproved work, and refuses trades billed through work items", async () => {
    for (const status of ["draft", "sent", "refused", "cancelled"]) {
      const amendmentId = await seedAmendment(status);
      expect((await invoice(amendmentId)).status, status).toBe(409);
    }
    expect(await Invoice.countDocuments({ companyId: A.companyId })).toBe(0);

    const accepted = await seedAmendment("accepted");
    await Company.updateOne({ _id: A.companyId }, { $set: { industryKey: "construction" } });
    expect((await invoice(accepted)).status).toBe(409);
    expect(await Invoice.countDocuments({ companyId: A.companyId })).toBe(0);
  });

  it("is not found for another company and forbidden without invoices:create", async () => {
    const amendmentId = await seedAmendment("accepted");
    session.user = A.technician;
    expect((await invoice(amendmentId)).status).toBe(403);
    const other = await seedGarageTenant("Garage Beta");
    session.user = other.admin;
    expect((await invoice(amendmentId)).status).toBe(404);
    expect(await Invoice.countDocuments({})).toBe(0);
  });
});
