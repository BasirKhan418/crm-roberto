/** Client report 27 Dec 2026 BUG-08: a doubtful scan stays a draft until its warnings are confirmed (server side). */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import Company from "@/db/models/Company";
import AuditLog from "@/db/models/AuditLog";
import Expense from "@/db/models/Expense";
import ExpenseCategory from "@/db/models/ExpenseCategory";
import { archiveExpense, getExpenseById, restoreArchivedExpense, updateExpense } from "@/db/repository/expense";
import { makeCompany, makeCompanyProfile, makeExpense, makePurchaseOrder, makeSupplier, makeUser } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(clearDb);

async function setup(text: string, readName: string, amountExclVatCents: number) {
  const company = await makeCompany({});
  const user = await makeUser({ companyId: company._id, role: "administrator" });
  await Company.updateOne({ _id: company._id }, { $set: { ownerUserId: user._id } });
  await makeCompanyProfile({ ownerUserId: user._id, companyId: company._id, companyName: "Toitures Test SARL" });
  const supplier = await makeSupplier({ userId: user._id, companyId: company._id, fullName: "Materiaux du Nord" });
  const order = await makePurchaseOrder({
    companyId: company._id,
    number: "BC-2026-004",
    supplierId: supplier._id,
    requestedBy: user._id,
    status: "sent",
    lines: [{ materialId: new mongoose.Types.ObjectId(), description: "Membrane", quantity: 100, unit: "m²", unitPriceExclTax: 9, vatRate: 17 }],
  });
  const category = await ExpenseCategory.create({ companyId: company._id, name: "Matériaux", slug: "materiaux", canonicalKey: "materials" });
  const expense = await makeExpense({ companyId: company._id, userId: user._id, amountExclVatCents });
  await Expense.updateOne(
    { _id: expense._id },
    { $set: { status: "draft", supplierId: supplier._id, categoryId: category._id, purchaseOrderId: order._id, ocrText: text, ocrExtraction: { supplierName: readName }, ocrStatus: "completed" } }
  );
  return { companyId: String(company._id), expenseId: String(expense._id), updatedBy: String(user._id) };
}

const OWN_ORDER = "Toitures Test SARL\nBON DE COMMANDE BC-2026-004\nFournisseur : Materiaux du Nord\nLivrer à : 12, rue du Chantier, L-4000 Esch-sur-Alzette\nMembrane bitumineuse 100 m²";
const INVOICE = "Materiaux du Nord\nFacture N° 118\nClient : Toitures Test SARL\nMembrane bitumineuse SBS 4 mm, 100 m² à 9,00 €\nTotal HT 900,00 €\nMerci de votre confiance";

describe("BUG-08 validating a scanned document", () => {
  it("our own purchase order with a wrong amount: refused, kept as a draft, then validated once confirmed", async () => {
    const context = await setup(OWN_ORDER, "Toitures Test SARL", 900);
    const refused = await updateExpense({ ...context, payload: { status: "active" } as never });
    expect(refused).toMatchObject({ success: false, code: "ocr_warnings" });
    expect((refused as { warnings: Array<{ code: string }> }).warnings.map((warning) => warning.code)).toEqual(["looks_like_purchase_order", "issuer_is_own_company", "amount_mismatch"]);
    expect((await Expense.findById(context.expenseId).lean<{ status: string }>())?.status).toBe("draft");

    const detail = await getExpenseById(context);
    expect(detail.success && detail.expense.ocrWarnings).toHaveLength(3);
    // Saving the draft without validating it needs no confirmation.
    expect((await updateExpense({ ...context, payload: { notes: "à vérifier" } as never })).success).toBe(true);

    const confirmed = await updateExpense({ ...context, payload: { status: "active", confirmOcrWarnings: true } as never });
    expect(confirmed.success).toBe(true);
    expect(await AuditLog.countDocuments({ entityId: context.expenseId, fieldName: "ocrWarningsConfirmed" })).toBe(1);
  });

  it("the supplier's invoice of the order is validated without a question", async () => {
    const context = await setup(INVOICE, "Materiaux du Nord", 90_000);
    expect((await updateExpense({ ...context, payload: { status: "active" } as never })).success).toBe(true);
  });

  it("archiving then restoring a draft does not validate it", async () => {
    const context = await setup(OWN_ORDER, "Toitures Test SARL", 900);
    await archiveExpense(context);
    const restored = await restoreArchivedExpense({ ...context, updatedByRole: "administrator" });
    expect(restored.success).toBe(true);
    expect((await Expense.findById(context.expenseId).lean<{ status: string }>())?.status).toBe("draft");
  });
});
