/**
 * Garage sector, phase 3 slice 5 (§15): payment allocation through the REAL route handlers.
 * - no decision → 409; the payer table shows each payer's share incl. VAT;
 * - one invoice per payer, exactly its share (insurer to the insurer with the owner kept, customer to the customer),
 *   claimId + payer + vehicle on the invoice; a second one → 409 with the invoice id;
 * - all payers invoiced → claim "invoiced"; the decision and repair amount are then locked;
 * - payments: all paid → "settled" (a removed payment → back to "invoiced"); a deleted invoice frees its payer;
 * - customer_pays_vat: insurer without VAT, customer pays the VAT on the insurer share;
 * - money access is required (403), other companies get 404.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import InsuranceClaim from "@/db/models/InsuranceClaim";
import Invoice from "@/db/models/Invoice";
import Vehicle from "@/db/models/Vehicle";
import { makeClient } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { params, request, type SessionUser, type Tenant } from "../custom-fields/helpers";
import { seedGarageTenant } from "./helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { GET as billingRoute } from "@/app/api/claims/[id]/billing/route";
import { POST as decisionRoute } from "@/app/api/claims/[id]/decision/route";
import { POST as invoicesRoute } from "@/app/api/claims/[id]/invoices/route";
import { PATCH as patchRoute } from "@/app/api/claims/[id]/route";
import { POST as createRoute } from "@/app/api/claims/route";
import { DELETE as deletePaymentRoute, POST as paymentRoute } from "@/app/api/invoices/[id]/payments/route";
import { DELETE as deleteInvoiceRoute } from "@/app/api/invoices/[id]/route";

let A: Tenant;
let B: Tenant;
let martin: string;
let axa: string;
let clio: string;

const billing = async (id: string) => billingRoute(request(`/api/claims/${id}/billing`), params(id));
const invoice = (id: string, payer: string) => invoicesRoute(request(`/api/claims/${id}/invoices`, "POST", { payer, locale: "fr" }), params(id));
const decide = (id: string, body: unknown) => decisionRoute(request(`/api/claims/${id}/decision`, "POST", body), params(id));
const pay = (invoiceId: string, amount?: number) => paymentRoute(request(`/api/invoices/${invoiceId}/payments`, "POST", amount != null ? { amount, method: "bank_transfer" } : { method: "bank_transfer" }), params(invoiceId));

async function newClaim(extra: Record<string, unknown> = {}) {
  const response = await createRoute(request("/api/claims", "POST", { type: "accident", clientId: martin, vehicleId: clio, claimReference: "AXA-778", ...extra }));
  expect(response.status, JSON.stringify(await response.clone().json())).toBe(201);
  return (await response.json()).item._id as string;
}

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  A = await seedGarageTenant("Garage Alpha");
  B = await seedGarageTenant("Garage Beta");
  session.user = A.admin;
  martin = String((await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "Jean Martin", email: "jean@client.test" }))._id);
  axa = String((await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "AXA Luxembourg", email: "claims@axa.test" }))._id);
  clio = String(
    (
      await Vehicle.create({
        companyId: A.companyId,
        clientId: martin,
        plate: "AB-123-CD",
        plateKey: "AB123CD",
        make: "Renault",
        model: "Clio",
        insurerId: new mongoose.Types.ObjectId(axa),
        insurancePolicyNumber: "POL-778",
        createdBy: new mongoose.Types.ObjectId(A.admin.id),
      })
    )._id
  );
});

describe("claim payment allocation", () => {
  it("invoices each payer once for exactly its share, then settles when everything is paid", async () => {
    const id = await newClaim();
    expect((await invoice(id, "insurer")).status).toBe(409); // no decision yet
    expect((await decide(id, { kind: "partially_approved", repairAmount: 200000, approvedAmount: 180000, deductibleAmount: 30000 })).status).toBe(200);

    const table = (await (await billing(id)).json()).item;
    expect(table.vatRate).toBe(17);
    expect(table.payers.map((row: { payer: string; allocated: number }) => [row.payer, row.allocated])).toEqual([
      ["insurer", 175500],
      ["customer", 58500],
    ]);

    const insurer = await invoice(id, "insurer");
    expect(insurer.status, JSON.stringify(await insurer.clone().json())).toBe(201);
    const insurerInvoiceId = (await insurer.json()).item.invoiceId;
    const stored = await Invoice.findById(insurerInvoiceId).lean<Record<string, unknown> & { clientId: unknown; ownerClientId: unknown; vehicleSnapshot: { plate: string }; lineItems: Array<{ name: string }> }>();
    expect(stored).toMatchObject({ claimPayer: "insurer", totalExcludingTax: 150000, totalIncludingTax: 175500, notes: "Numéro de police : POL-778" });
    expect(String(stored!.clientId)).toBe(axa);
    expect(String(stored!.ownerClientId)).toBe(martin);
    expect(String(stored!.claimId)).toBe(id);
    expect(stored!.vehicleSnapshot.plate).toBe("AB-123-CD");
    expect(stored!.lineItems[0].name).toContain("AXA-778");

    const again = await invoice(id, "insurer");
    expect(again.status).toBe(409);
    expect((await again.json()).invoiceId).toBe(insurerInvoiceId);
    expect((await InsuranceClaim.findById(id).lean<{ status: string }>())!.status).toBe("partially_approved");

    const customer = await invoice(id, "customer");
    expect(customer.status).toBe(201);
    const customerInvoiceId = (await customer.json()).item.invoiceId;
    expect((await Invoice.findById(customerInvoiceId).lean<{ totalIncludingTax: number; clientId: unknown }>())).toMatchObject({ totalIncludingTax: 58500 });
    expect((await InsuranceClaim.findById(id).lean<{ status: string }>())!.status).toBe("invoiced");

    // Locked once invoiced.
    expect((await decide(id, { kind: "approved", repairAmount: 200000, approvedAmount: 200000 })).status).toBe(409);
    expect((await patchRoute(request(`/api/claims/${id}`, "PATCH", { repairAmount: 250000 }), params(id))).status).toBe(409);

    // Payments: insurer paid, then customer paid → settled; a removed payment → back to invoiced.
    expect((await pay(insurerInvoiceId)).status).toBe(200);
    expect((await InsuranceClaim.findById(id).lean<{ status: string }>())!.status).toBe("invoiced");
    const paid = await pay(customerInvoiceId);
    expect(paid.status).toBe(200);
    expect((await InsuranceClaim.findById(id).lean<{ status: string }>())!.status).toBe("settled");
    const after = (await (await billing(id)).json()).item;
    expect(after.totals).toEqual({ allocated: 234000, invoiced: 234000, received: 234000, outstanding: 0 });

    const paymentId = (await paid.json()).data.payment._id;
    const removed = await deletePaymentRoute(request(`/api/invoices/${customerInvoiceId}/payments?paymentId=${paymentId}`, "DELETE", { paymentId }), params(customerInvoiceId));
    expect(removed.status, JSON.stringify(await removed.clone().json())).toBe(200);
    expect((await InsuranceClaim.findById(id).lean<{ status: string }>())!.status).toBe("invoiced");
  });

  it("a deleted invoice frees its payer; the claim goes back to completed", async () => {
    const id = await newClaim();
    await decide(id, { kind: "approved", repairAmount: 100000, approvedAmount: 100000 });
    // Approved in full without deductible: only the insurer owes something.
    const table = (await (await billing(id)).json()).item;
    expect(table.payers[1]).toMatchObject({ payer: "customer", allocated: 0 });
    expect((await invoice(id, "customer")).status).toBe(409);
    const created = await invoice(id, "insurer");
    const invoiceId = (await created.json()).item.invoiceId;
    expect((await InsuranceClaim.findById(id).lean<{ status: string }>())!.status).toBe("invoiced");

    expect((await deleteInvoiceRoute(request(`/api/invoices/${invoiceId}`, "DELETE"), params(invoiceId))).status).toBe(200);
    const claim = await InsuranceClaim.findById(id).lean<{ status: string; history: Array<{ kind: string; data?: { deleted?: boolean } }> }>();
    expect(claim!.status).toBe("completed");
    expect(claim!.history.at(-1)).toMatchObject({ kind: "invoice", data: { deleted: true } });
    expect((await invoice(id, "insurer")).status).toBe(201);
  });

  it("customer pays VAT: the insurer invoice has no VAT, the customer pays the VAT on the insurer share", async () => {
    const id = await newClaim({ vatTreatment: "customer_pays_vat" });
    await decide(id, { kind: "partially_approved", repairAmount: 200000, approvedAmount: 180000, deductibleAmount: 30000 });
    const insurerId = (await (await invoice(id, "insurer")).json()).item.invoiceId;
    const customerId = (await (await invoice(id, "customer")).json()).item.invoiceId;
    expect(await Invoice.findById(insurerId).lean()).toMatchObject({ totalExcludingTax: 150000, totalVat: 0, totalIncludingTax: 150000 });
    expect(await Invoice.findById(customerId).lean()).toMatchObject({ totalIncludingTax: 58500 + 25500 });
  });

  it("needs an insurer and money access; other companies get 404", async () => {
    const id = await newClaim();
    await InsuranceClaim.updateOne({ _id: id }, { $set: { insurerId: null } });
    await decide(id, { kind: "approved", repairAmount: 100000, approvedAmount: 100000 });
    expect((await invoice(id, "insurer")).status).toBe(409);

    session.user = A.technician;
    expect((await billing(id)).status).not.toBe(200);
    session.user = B.admin;
    expect((await billing(id)).status).toBe(404);
    expect((await invoice(id, "insurer")).status).toBe(404);
  });
});
