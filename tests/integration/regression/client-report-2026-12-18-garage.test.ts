/**
 * Garage QA report 18 Dec 2026 (ROBY-HUB_rapport_controle_qualite_garage_2026-12-18), server side, through the REAL
 * route handlers on a garage company:
 * - G4: an invoice / quote created from a vehicle joins the vehicle's only open repair order;
 * - G6: a claim with an invoice can never be deleted, whatever its status;
 * - G7 / RG22: a payment above the balance is refused (400 payment_above_remaining), never cut silently;
 * - G8: the claim invoice preview creates nothing and assigns no number;
 * - G9: repair orders are numbered OR-YYYY-NNN, garage expense categories are seeded;
 * - G10: the "ready" card and the step line count the same orders (a legacy order without step = "scheduled");
 * - RG4: a task started / finished moves the repair order forward;
 * - RG9: a payment of a claim invoice is written to the claim history;
 * - FG3: a tyre set's storage is invoiced once per storage period (draft invoice, customer, vehicle, fee line).
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import ExpenseCategory from "@/db/models/ExpenseCategory";
import InsuranceClaim from "@/db/models/InsuranceClaim";
import Invoice from "@/db/models/Invoice";
import Project from "@/db/models/Project";
import TyreSet from "@/db/models/TyreSet";
import Vehicle from "@/db/models/Vehicle";
import { ensureDefaultExpenseCategories } from "@/db/repository/expenseCategory";
import { makeClient } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { params, request, type SessionUser, type Tenant } from "../custom-fields/helpers";
import { seedGarageTenant } from "../garage/helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { POST as decisionRoute } from "@/app/api/claims/[id]/decision/route";
import { GET as previewRoute } from "@/app/api/claims/[id]/invoices/preview/route";
import { POST as claimInvoiceRoute } from "@/app/api/claims/[id]/invoices/route";
import { DELETE as deleteClaimRoute, GET as getClaimRoute } from "@/app/api/claims/[id]/route";
import { POST as createClaimRoute } from "@/app/api/claims/route";
import { GET as dashboardRoute } from "@/app/api/dashboard/garage/route";
import { POST as paymentRoute } from "@/app/api/invoices/[id]/payments/route";
import { POST as createInvoiceRoute } from "@/app/api/invoices/route";
import { POST as createProjectRoute } from "@/app/api/projects/route";
import { POST as createQuoteRoute } from "@/app/api/quotes/route";
import { POST as taskStatusRoute } from "@/app/api/tasks/[id]/status/route";
import { POST as createTaskRoute } from "@/app/api/tasks/route";
import { GET as getTyreRoute } from "@/app/api/tyres/[id]/route";
import { POST as storageInvoiceRoute } from "@/app/api/tyres/[id]/storage-invoice/route";
import { POST as createTyreRoute } from "@/app/api/tyres/route";

let A: Tenant;
let martin: string;
let axa: string;
let clio: string;
const oid = (value: string) => new mongoose.Types.ObjectId(value);
const line = { lineType: "custom", name: "Vidange", quantity: 1, unitPriceExcludingTax: 100, vatRate: 17 };

async function order(body: Record<string, unknown> = {}) {
  const response = await createProjectRoute(request("/api/projects", "POST", { name: "Révision", clientId: martin, vehicleId: clio, ...body }));
  expect(response.status, JSON.stringify(await response.clone().json())).toBe(201);
  return (await response.json()).item as { _id: string; number: string };
}

async function decidedClaim() {
  const created = await createClaimRoute(request("/api/claims", "POST", { type: "accident", clientId: martin, vehicleId: clio, claimReference: "AXA-778", insurerId: axa }));
  expect(created.status, JSON.stringify(await created.clone().json())).toBe(201);
  const id = (await created.json()).item._id as string;
  const decided = await decisionRoute(request(`/api/claims/${id}/decision`, "POST", { kind: "partially_approved", repairAmount: 200000, approvedAmount: 180000, deductibleAmount: 30000 }), params(id));
  expect(decided.status, JSON.stringify(await decided.clone().json())).toBe(200);
  return id;
}

const pay = (invoiceId: string, amount: number) => paymentRoute(request(`/api/invoices/${invoiceId}/payments`, "POST", { amount, method: "bank_transfer" }), params(invoiceId));

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  A = await seedGarageTenant("Garage Oliveira");
  session.user = A.admin;
  martin = String((await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "Jean Martin", email: "jean@client.test" }))._id);
  axa = String((await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "AXA Luxembourg", email: "claims@axa.test" }))._id);
  clio = String(
    (await Vehicle.create({ companyId: A.companyId, clientId: martin, plate: "AB-123-CD", plateKey: "AB123CD", make: "Renault", model: "Clio", mileageKm: 40000, insurerId: oid(axa), insurancePolicyNumber: "POL-778", createdBy: oid(A.admin.id) }))._id
  );
});

describe("garage report 18 Dec 2026: repair order", () => {
  it("G9: a garage repair order is numbered OR-YYYY-NNN", async () => {
    const created = await order();
    expect(created.number).toMatch(/^OR-\d{4}-\d{3}$/);
  });

  it("G4: an invoice and a quote created from the vehicle join its only open repair order", async () => {
    const repair = await order();
    const invoice = await createInvoiceRoute(request("/api/invoices", "POST", { clientId: martin, vehicleId: clio, subject: "Vidange", lineItems: [line] }));
    expect(invoice.status, JSON.stringify(await invoice.clone().json())).toBe(201);
    const storedInvoice = await Invoice.findById((await invoice.json()).data._id).lean<{ projectId?: unknown }>();
    expect(String(storedInvoice!.projectId)).toBe(repair._id);

    const quote = await createQuoteRoute(request("/api/quotes", "POST", { clientId: martin, vehicleId: clio, lineItems: [line] }));
    expect(quote.status, JSON.stringify(await quote.clone().json())).toBe(201);
    const quoteBody = await quote.json();
    const quoteId = quoteBody.data?._id ?? quoteBody.item?._id ?? quoteBody._id;
    const storedQuote = await mongoose.connection.collection("quotes").findOne({ _id: oid(quoteId) });
    expect(String(storedQuote!.projectId)).toBe(repair._id);

    // Two open orders for the vehicle: no guess.
    await order({ name: "Carrosserie" });
    const ambiguous = await createInvoiceRoute(request("/api/invoices", "POST", { clientId: martin, vehicleId: clio, subject: "Vidange", lineItems: [line] }));
    const ambiguousInvoice = await Invoice.findById((await ambiguous.json()).data._id).lean<{ projectId?: unknown }>();
    expect(ambiguousInvoice!.projectId ?? null).toBeNull();
  });

  it("RG4: a task started on the repair order moves it forward", async () => {
    const repair = await order();
    await Project.updateOne({ _id: repair._id }, { $set: { workflowStep: "scheduled", status: "planned" } });
    const task = await createTaskRoute(request("/api/tasks", "POST", { title: "Vidange", projectId: repair._id }));
    expect(task.status, JSON.stringify(await task.clone().json())).toBe(201);
    const taskId = (await task.json()).item._id as string;
    const moved = await taskStatusRoute(request(`/api/tasks/${taskId}/status`, "POST", { to: "in_progress" }), params(taskId));
    expect(moved.status, JSON.stringify(await moved.clone().json())).toBe(200);
    const stored = await Project.findById(repair._id).lean<{ workflowStep: string; status: string }>();
    expect(stored!.workflowStep).not.toBe("scheduled");
    expect(stored!.status).toBe("in_progress");
  });

  it("G10: the ready card and the step line count the same orders; a legacy order without step is scheduled", async () => {
    const ready = await order();
    await Project.updateOne({ _id: ready._id }, { $set: { workflowStep: "ready", status: "completed" } });
    const legacy = await order({ name: "Ancien" });
    await Project.updateOne({ _id: legacy._id }, { $unset: { workflowStep: 1 } });
    const cancelled = await order({ name: "Annulé" });
    await Project.updateOne({ _id: cancelled._id }, { $set: { workflowStep: "ready", status: "cancelled" } });

    const response = await dashboardRoute();
    expect(response.status).toBe(200);
    const data = (await response.json()).dashboard;
    const stepCount = (step: string) => (data.orders.byStep as Array<{ step: string; count: number }>).find((row) => row.step === step)?.count ?? 0;
    expect(data.orders.ready).toBe(1);
    expect(stepCount("ready")).toBe(1);
    expect(stepCount("scheduled")).toBeGreaterThanOrEqual(1);
  });

  it("G9: the garage expense categories are seeded (parts, tyres, oils, bodywork subcontracting, tools)", async () => {
    await ensureDefaultExpenseCategories(String(A.companyId));
    const slugs = (await ExpenseCategory.find({ companyId: A.companyId }).lean<Array<{ slug?: string; key?: string }>>()).map((row) => row.slug ?? row.key);
    expect(slugs).toEqual(expect.arrayContaining(["spare-parts", "tyres", "oils-lubricants", "bodywork-subcontracting", "tools"]));
  });
});

describe("garage report 18 Dec 2026: claims and payments", () => {
  it("G8: the preview shows the invoice without creating it or taking a number", async () => {
    const id = await decidedClaim();
    const preview = await previewRoute(request(`/api/claims/${id}/invoices/preview?payer=insurer&locale=fr`), params(id));
    expect(preview.status, JSON.stringify(await preview.clone().json())).toBe(200);
    const item = (await preview.json()).item;
    expect(item.lines.length).toBeGreaterThan(0);
    expect(JSON.stringify(item)).toContain("175500");
    expect(await mongoose.connection.collection("invoices").countDocuments({})).toBe(0);
  });

  it("G7 + RG9: an overpayment is refused; a payment goes to the claim history; G6: an invoiced claim cannot be deleted", async () => {
    const id = await decidedClaim();
    const created = await claimInvoiceRoute(request(`/api/claims/${id}/invoices`, "POST", { payer: "insurer", locale: "fr" }), params(id));
    expect(created.status, JSON.stringify(await created.clone().json())).toBe(201);
    const invoiceId = (await created.json()).item.invoiceId as string;

    const tooMuch = await pay(invoiceId, 175501);
    expect(tooMuch.status).toBe(400);
    expect(await tooMuch.json()).toMatchObject({ code: "payment_above_remaining" });
    expect(await mongoose.connection.collection("payments").countDocuments({ invoiceId: oid(invoiceId) })).toBe(0);

    expect((await pay(invoiceId, 100000)).status).toBe(200);
    const history = (await (await getClaimRoute(request(`/api/claims/${id}`), params(id))).json()).item.history as Array<{ kind: string; data?: Record<string, unknown> | null }>;
    expect(history).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "payment" })]));

    // G6: closed by hand, still invoiced → never deleted.
    await InsuranceClaim.updateOne({ _id: id }, { $set: { status: "closed" } });
    const deleted = await deleteClaimRoute(request(`/api/claims/${id}`, "DELETE"), params(id));
    expect(deleted.status).toBe(409);
    expect(await InsuranceClaim.countDocuments({ _id: id, deletedAt: null })).toBe(1);
  });
});

describe("garage report 18 Dec 2026: tyre storage invoice (FG3)", () => {
  async function storedSet(extra: Record<string, unknown> = {}) {
    const response = await createTyreRoute(request("/api/tyres", "POST", { clientId: martin, vehicleId: clio, season: "winter", size: "205/55 R16", location: "A-03-2", storageFeeCents: 4500, ...extra }));
    expect(response.status, JSON.stringify(await response.clone().json())).toBe(201);
    return (await response.json()).item as { _id: string; number: string };
  }

  it("creates one draft invoice per storage period (customer, vehicle, fee line) and refuses a second one", async () => {
    const set = await storedSet();
    const first = await storageInvoiceRoute(request(`/api/tyres/${set._id}/storage-invoice`, "POST", {}), params(set._id));
    expect(first.status, JSON.stringify(await first.clone().json())).toBe(201);
    const { invoiceId } = (await first.json()).data as { invoiceId: string };
    const invoice = await Invoice.findById(invoiceId).lean<{ status: string; clientId: unknown; vehicleSnapshot?: { plate: string }; lineItems: Array<{ name: string; unitPriceExcludingTax: number }>; totalExcludingTax: number }>();
    expect(invoice!.status).toBe("draft");
    expect(String((invoice as unknown as { companyId: unknown }).companyId)).toBe(String(A.companyId));
    expect(String(invoice!.clientId)).toBe(martin);
    expect(invoice!.vehicleSnapshot?.plate).toBe("AB-123-CD");
    expect(invoice!.lineItems[0].unitPriceExcludingTax).toBe(45);
    expect(invoice!.lineItems[0].name).toContain(set.number);

    const again = await storageInvoiceRoute(request(`/api/tyres/${set._id}/storage-invoice`, "POST", {}), params(set._id));
    expect(again.status).toBe(409);
    expect(await mongoose.connection.collection("invoices").countDocuments({})).toBe(1);

    const view = (await (await getTyreRoute(request(`/api/tyres/${set._id}`), params(set._id))).json()).item;
    expect(view.storageInvoice).toMatchObject({ _id: invoiceId });
    expect(view.history[0]).toMatchObject({ kind: "storage_invoiced" });
  });

  it("refuses without a storage fee; another company cannot invoice the set", async () => {
    const set = await storedSet({ storageFeeCents: null });
    expect((await storageInvoiceRoute(request(`/api/tyres/${set._id}/storage-invoice`, "POST", {}), params(set._id))).status).toBe(409);
    await TyreSet.updateOne({ _id: set._id }, { $set: { storageFeeCents: 3000 } });
    const other = await seedGarageTenant("Garage Beta");
    session.user = other.admin;
    expect((await storageInvoiceRoute(request(`/api/tyres/${set._id}/storage-invoice`, "POST", {}), params(set._id))).status).toBe(404);
  });
});
