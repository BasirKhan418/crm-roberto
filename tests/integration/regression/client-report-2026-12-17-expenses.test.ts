/**
 * Client report 17 Dec 2026, expenses / OCR.
 * R17: a receipt supplier read in capitals and without accents is matched to the stored supplier, whose name wins.
 * R18: « Créer le fournisseur » / « Rattacher » link a supplier to an expense (PATCH { supplierId }, parsed as the
 * route does), also once paid.
 * R19: the project is found from its number written without dashes.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import Expense from "@/db/models/Expense";
import { updateExpense } from "@/db/repository/expense";
import { applyDraftExpenseOcrSuggestion } from "@/db/repository/expense-ocr";
import { updateExpenseSchema } from "@/validators/expense.schema";
import { makeClient, makeProject, makeSupplier } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { seedTenant, type Tenant } from "../custom-fields/helpers";

let A: Tenant;

async function expense(createdBy: string, extra: Record<string, unknown> = {}) {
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

describe("R17 + R19: OCR suggestion", () => {
  it("matches « MATERIAUX DU NORD » to « Matériaux du Nord » and keeps the stored name; finds PRJ 2026 003", async () => {
    const client = await makeClient({ userId: A.admin.id, companyId: A.companyId });
    const project = await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: client._id, number: "PRJ-2026-003", status: "in_progress" });
    const supplier = await makeSupplier({ userId: A.admin.id, companyId: A.companyId, fullName: "Matériaux du Nord" });
    const expenseId = await expense(A.admin.id);

    const result = await applyDraftExpenseOcrSuggestion({
      companyId: String(A.companyId),
      expenseId,
      updatedBy: A.admin.id,
      suggestion: {
        aiAmounts: { amountInclVat: 117, vatRate: 17 },
        // As the worker passes it: the tidied OCR name, repeated as notes.
        supplierName: "Materiaux du Nord",
        notes: "Materiaux du Nord",
        extraction: { supplierName: "Materiaux du Nord" },
        extractedText: "MATERIAUX DU NORD\nChantier PRJ 2026 003\nTotal TTC 117,00",
      },
    });
    expect(result.success).toBe(true);
    const saved = await Expense.findById(expenseId).lean<Record<string, unknown>>();
    expect(String(saved!.supplierId)).toBe(String(supplier._id));
    expect(saved!.notes).toBe("Matériaux du Nord");
    expect((saved!.ocrExtraction as { supplierName?: string }).supplierName).toBe("Matériaux du Nord");
    expect(saved!.projectId).toBe(String(project._id));
  });

  it("an unmatched supplier keeps the name read (no supplier linked)", async () => {
    const expenseId = await expense(A.admin.id);
    await applyDraftExpenseOcrSuggestion({
      companyId: String(A.companyId),
      expenseId,
      updatedBy: A.admin.id,
      suggestion: { supplierName: "Brico Depot SARL", notes: "Brico Depot SARL", extraction: { supplierName: "Brico Depot SARL" } },
    });
    const saved = await Expense.findById(expenseId).lean<Record<string, unknown>>();
    expect(saved!.supplierId ?? null).toBeNull();
    expect((saved!.ocrExtraction as { supplierName?: string }).supplierName).toBe("Brico Depot SARL");
  });
});

describe("R18: link the detected supplier to the expense", () => {
  it("links a supplier to an active expense that has no category (found in the browser re-test)", async () => {
    const supplier = await makeSupplier({ userId: A.admin.id, companyId: A.companyId, fullName: "Matériaux Dupont SA" });
    const expenseId = await expense(A.admin.id, {
      status: "active",
      amountExclVatCents: 10000,
      vatAmountCents: 1700,
      amountInclVatCents: 11700,
      categoryId: null,
      ocrExtraction: { supplierName: "Matériaux Dupont SA" },
    });
    const result = await updateExpense({
      companyId: String(A.companyId),
      expenseId,
      updatedBy: A.admin.id,
      payload: updateExpenseSchema.parse({ supplierId: String(supplier._id) }),
    });
    expect(result.success).toBe(true);
    const saved = await Expense.findById(expenseId).lean<Record<string, unknown>>();
    expect(String(saved!.supplierId)).toBe(String(supplier._id));
  });

  it("still refuses to activate a draft without a category", async () => {
    const expenseId = await expense(A.admin.id, { amountExclVatCents: 10000, vatAmountCents: 1700, amountInclVatCents: 11700 });
    const result = await updateExpense({
      companyId: String(A.companyId),
      expenseId,
      updatedBy: A.admin.id,
      payload: updateExpenseSchema.parse({ status: "active" }),
    });
    expect(result.success).toBe(false);
  });

  it("links a supplier to a draft expense", async () => {
    const supplier = await makeSupplier({ userId: A.admin.id, companyId: A.companyId, fullName: "Brico Depot SARL" });
    const expenseId = await expense(A.admin.id, { ocrExtraction: { supplierName: "Brico Depot SARL" } });
    const result = await updateExpense({
      companyId: String(A.companyId),
      expenseId,
      updatedBy: A.admin.id,
      payload: updateExpenseSchema.parse({ supplierId: String(supplier._id) }),
    });
    expect(result.success).toBe(true);
    const saved = await Expense.findById(expenseId).lean<Record<string, unknown>>();
    expect(String(saved!.supplierId)).toBe(String(supplier._id));
    expect(saved!.status).toBe("draft");
  });

  it("links a supplier to an expense already paid, without touching its amounts", async () => {
    const supplier = await makeSupplier({ userId: A.admin.id, companyId: A.companyId, fullName: "Brico Depot SARL" });
    // TTC as read on the receipt (one cent off HT × rate): linking must not count as a financial change.
    const expenseId = await expense(A.admin.id, {
      status: "active",
      paymentStatus: "paid",
      amountExclVatCents: 10000,
      vatAmountCents: 1701,
      amountInclVatCents: 11701,
      amountPaidCents: 11701,
      paymentMethod: "bank_transfer",
      paidBy: "company",
      paidAt: new Date(),
      categoryId: new mongoose.Types.ObjectId(),
    });
    const result = await updateExpense({
      companyId: String(A.companyId),
      expenseId,
      updatedBy: A.admin.id,
      payload: updateExpenseSchema.parse({ supplierId: String(supplier._id) }),
    });
    expect(result).toMatchObject({ success: true });
    const saved = await Expense.findById(expenseId).lean<Record<string, unknown>>();
    expect(String(saved!.supplierId)).toBe(String(supplier._id));
    expect(saved).toMatchObject({ paymentStatus: "paid", amountInclVatCents: 11701, amountPaidCents: 11701 });
  });

  it("refuses a supplier of another company", async () => {
    const B = await seedTenant("Other SA");
    const foreign = await makeSupplier({ userId: B.admin.id, companyId: B.companyId, fullName: "Ailleurs SA" });
    const expenseId = await expense(A.admin.id);
    const result = await updateExpense({
      companyId: String(A.companyId),
      expenseId,
      updatedBy: A.admin.id,
      payload: updateExpenseSchema.parse({ supplierId: String(foreign._id) }),
    });
    expect(result.success).toBe(false);
  });
});
