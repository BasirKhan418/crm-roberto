/**
 * Client functional test report 16 Dec 2026, phase 4. I6: a supplier invoice read by OCR gives the TTC and the VAT
 * apart from the net, and suggests the supplier (created by a colleague) and the project printed on it.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import Expense from "@/db/models/Expense";
import Invoice from "@/db/models/Invoice";
import { listCreditNotes } from "@/db/repository/credit-notes";
import { applyDraftExpenseOcrSuggestion } from "@/db/repository/expense-ocr";
import { makeClient, makeInvoice, makeProject, makeSupplier } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { seedTenant, type Tenant } from "../custom-fields/helpers";

let A: Tenant;

const INVOICE = `MATÉRIAUX DU NORD S.A.
Facture n° F-2026-1187 du 12/12/2026
Chantier : CH-2026-004
Total HT                           4 550,88 €
TVA 17 %                             773,65 €
Total TTC                          5 324,53 €`;

async function draftExpense(createdBy: string, extra: Record<string, unknown> = {}) {
  const doc = await Expense.create({
    companyId: A.companyId,
    status: "draft",
    paymentStatus: "unpaid",
    amountExclVatCents: 0,
    vatRate: 17,
    vatAmountCents: 0,
    amountInclVatCents: 0,
    expenseDate: new Date(),
    createdBy: new mongoose.Types.ObjectId(createdBy),
    updatedBy: new mongoose.Types.ObjectId(createdBy),
    ...extra,
  });
  return String(doc._id);
}

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  A = await seedTenant("Construction SA");
});

describe("I6: expense read by OCR", () => {
  it("TTC and VAT read apart, the colleague's supplier and the printed project suggested", async () => {
    const client = await makeClient({ userId: A.admin.id, companyId: A.companyId });
    const project = await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: client._id, number: "CH-2026-004", status: "in_progress" });
    await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: client._id, number: "CH-2026-005", status: "in_progress" });
    // The supplier was created by the administrator; the technician scans the invoice.
    const supplier = await makeSupplier({ userId: A.admin.id, companyId: A.companyId, fullName: "Matériaux du Nord" });
    const expenseId = await draftExpense(A.technician.id);

    const result = await applyDraftExpenseOcrSuggestion({
      companyId: String(A.companyId),
      expenseId,
      updatedBy: A.technician.id,
      suggestion: {
        // The AI's error in the report: the TTC repeats the net, VAT 0 %.
        aiAmounts: { amountInclVat: 4550.88, amountExclVat: 4550.88, vatAmount: null, vatRate: 0 },
        supplierName: "Matériaux du Nord S.A.",
        extractedText: INVOICE,
      },
    });
    expect(result.success).toBe(true);
    const saved = await Expense.findById(expenseId).lean<Record<string, unknown>>();
    expect(saved).toMatchObject({ amountExclVatCents: 455088, vatRate: 17, vatAmountCents: 77365, amountInclVatCents: 532453 });
    expect(String(saved!.supplierId)).toBe(String(supplier._id));
    expect(saved!.projectId).toBe(String(project._id));
  });

  it("an expense already linked to a project keeps it; an unknown rate is the company's default, not 0 %", async () => {
    const expenseId = await draftExpense(A.admin.id, { projectId: "kept-project" });
    await applyDraftExpenseOcrSuggestion({
      companyId: String(A.companyId),
      expenseId,
      updatedBy: A.admin.id,
      suggestion: { aiAmounts: { amountInclVat: 117 }, extractedText: "Ticket CH-2026-004\nMerci" },
    });
    const saved = await Expense.findById(expenseId).lean<Record<string, unknown>>();
    expect(saved).toMatchObject({ projectId: "kept-project", amountInclVatCents: 11700, amountExclVatCents: 10000, vatRate: 17 });
  });
});

describe("Phase 5: « Avoirs » menu (listCreditNotes)", () => {
  async function creditNote(tenant: Tenant, invoiceId: unknown, number: string, cents: number, extra: Record<string, unknown> = {}) {
    await Invoice.collection.insertOne({
      companyId: tenant.companyId,
      userId: new mongoose.Types.ObjectId(tenant.admin.id),
      invoiceKind: "credit_note",
      invoiceNumber: number,
      date: new Date("2026-12-10T00:00:00Z"),
      clientSnapshot: { fullName: "Copropriété Les Tilleuls" },
      creditNoteOfInvoiceId: invoiceId,
      creditNoteReason: "Erreur de quantité",
      totalExcludingTax: cents,
      totalIncludingTax: Math.round(cents * 1.17),
      createdAt: new Date(),
      ...extra,
    });
  }

  it("lists only the company's credit notes, with their invoice, and sums them", async () => {
    const B = await seedTenant("Other SA");
    const client = await makeClient({ userId: A.admin.id, companyId: A.companyId });
    const invoice = await makeInvoice({ userId: A.admin.id, companyId: A.companyId, client, sequence: 1 });
    await creditNote(A, invoice._id, "AV-2026-001", 10000);
    await creditNote(A, invoice._id, "AV-2026-002", 5000, { date: new Date("2026-12-12T00:00:00Z") });
    await creditNote(B, null, "AV-2026-001", 99900);
    // An ordinary invoice is not a credit note.
    const list = await listCreditNotes({ tenant: A.scope });
    expect(list.total).toBe(2);
    expect(list.items.map((item) => item.number)).toEqual(["AV-2026-002", "AV-2026-001"]);
    expect(list.items[0].invoice).toEqual({ _id: String(invoice._id), number: invoice.invoiceNumber });
    expect(list.sums).toEqual({ totalExcludingTax: 15000, totalIncludingTax: 11700 + 5850 });

    const searched = await listCreditNotes({ tenant: A.scope, search: "002" });
    expect(searched.items.map((item) => item.number)).toEqual(["AV-2026-002"]);
    const period = await listCreditNotes({ tenant: A.scope, from: new Date("2026-12-11T00:00:00Z") });
    expect(period.total).toBe(1);
  });
});
