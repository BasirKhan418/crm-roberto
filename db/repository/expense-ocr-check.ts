/**
 * Client report 27 Dec 2026 BUG-08: the warnings of scanned supplier documents (lib/expenses/ocr-document-check.ts),
 * worked out from what is stored now: choosing the right supplier or correcting the amount makes a warning go away.
 */
import mongoose from "mongoose";

import Company from "@/db/models/Company";
import Expense from "@/db/models/Expense";
import PurchaseOrder from "@/db/models/PurchaseOrder";
import Supplier from "@/db/models/Supplier";
import { resolveCompanyOwnerUserId } from "@/db/repository/company-owner";
import { getCompanyProfileByUserId } from "@/db/repository/cprofile";
import { loadTenantScope } from "@/lib/company-scope";
import { checkOcrDocument, type OcrWarning } from "@/lib/expenses/ocr-document-check";
import { roundMoney } from "@/lib/money";
import { scopedFilter } from "@/lib/tenant";

type ObjectIdT = mongoose.Types.ObjectId;

/** The fields read here; an expense row, or that row with the values about to be saved over it. */
export type OcrCheckedExpense = {
  _id: unknown;
  ocrText?: unknown;
  ocrExtraction?: unknown;
  supplierId?: unknown;
  purchaseOrderId?: unknown;
  amountExclVatCents?: unknown;
};

const idOf = (value: unknown): string | null => {
  const raw = value && typeof value === "object" && "_id" in value ? (value as { _id: unknown })._id : value;
  const text = raw ? String(raw) : "";
  return mongoose.isValidObjectId(text) ? text : null;
};
const objectIds = (values: Array<string | null>) => [...new Set(values.filter((value): value is string => value !== null))].map((value) => new mongoose.Types.ObjectId(value));

/** Warnings per expense id; an expense that was neither scanned nor made from an order has none. */
export async function expenseOcrWarnings(companyId: string, expenses: readonly OcrCheckedExpense[]): Promise<Map<string, OcrWarning[]>> {
  const out = new Map<string, OcrWarning[]>();
  const checked = expenses.filter((expense) => (typeof expense.ocrText === "string" && expense.ocrText.trim()) || idOf(expense.purchaseOrderId));
  if (checked.length === 0 || !mongoose.isValidObjectId(companyId)) return out;
  const company = new mongoose.Types.ObjectId(companyId);
  const orderIds = objectIds(checked.map((expense) => idOf(expense.purchaseOrderId)));
  const supplierIds = objectIds(checked.map((expense) => idOf(expense.supplierId)));
  const tenant = await loadTenantScope(companyId);
  const [companyRow, suppliers, orders, invoiced] = await Promise.all([
    Company.findOne({ _id: company }).select("name ownerUserId").lean<{ name?: string; ownerUserId?: ObjectIdT | null } | null>(),
    supplierIds.length
      ? Supplier.find(scopedFilter(tenant, "user", { _id: { $in: supplierIds } }))
          .select("_id fullName companyName vatNumber")
          .lean<Array<{ _id: ObjectIdT; fullName?: string; companyName?: string; vatNumber?: string }>>()
      : [],
    orderIds.length
      ? PurchaseOrder.find({ _id: { $in: orderIds }, companyId: company })
          .select("_id number totalExclTax lines.receivedQty lines.unitPriceExclTax")
          .lean<Array<{ _id: ObjectIdT; number: string; totalExclTax?: number; lines: Array<{ receivedQty?: number; unitPriceExclTax?: number }> }>>()
      : [],
    orderIds.length
      ? Expense.find({ companyId: company, purchaseOrderId: { $in: orderIds }, status: "active", deletedAt: null })
          .select("_id purchaseOrderId amountExclVatCents")
          .lean<Array<{ _id: ObjectIdT; purchaseOrderId: ObjectIdT; amountExclVatCents?: number }>>()
      : [],
  ]);
  const owner = companyRow?.ownerUserId ? await resolveCompanyOwnerUserId({ userId: companyRow.ownerUserId, companyId }) : null;
  const profileResult = owner ? await getCompanyProfileByUserId(tenant, owner) : null;
  const profile = (profileResult?.success ? profileResult.profile : null) as { companyName?: string | null; vatNumber?: string | null } | null;
  const supplierById = new Map(suppliers.map((row) => [String(row._id), row]));
  const orderById = new Map(orders.map((row) => [String(row._id), row]));

  for (const expense of checked) {
    const supplier = supplierById.get(idOf(expense.supplierId) ?? "");
    const order = orderById.get(idOf(expense.purchaseOrderId) ?? "");
    let expectedCents: number[] = [];
    if (order) {
      const ordered = Math.round((order.totalExclTax ?? 0) * 100);
      const delivered = Math.round(roundMoney(order.lines.reduce((sum, line) => sum + roundMoney((line.receivedQty ?? 0) * (line.unitPriceExclTax ?? 0)), 0)) * 100);
      const others = invoiced
        .filter((row) => String(row.purchaseOrderId) === String(order._id) && String(row._id) !== String(expense._id))
        .reduce((sum, row) => sum + (Number(row.amountExclVatCents) || 0), 0);
      // The whole order, what was delivered, or what is left to invoice of either.
      expectedCents = [ordered, delivered, ordered - others, delivered - others];
    }
    const extraction = expense.ocrExtraction as { supplierName?: unknown } | null | undefined;
    const warnings = checkOcrDocument({
      text: typeof expense.ocrText === "string" ? expense.ocrText : "",
      readSupplierName: typeof extraction?.supplierName === "string" ? extraction.supplierName : null,
      supplier: supplier ? { names: [supplier.companyName, supplier.fullName], vatNumber: supplier.vatNumber } : null,
      company: { names: [profile?.companyName, companyRow?.name], vatNumber: profile?.vatNumber },
      amountExclVatCents: Number(expense.amountExclVatCents) || 0,
      order: order ? { number: order.number, expectedCents } : null,
    });
    if (warnings.length > 0) out.set(String(expense._id), warnings);
  }
  return out;
}
