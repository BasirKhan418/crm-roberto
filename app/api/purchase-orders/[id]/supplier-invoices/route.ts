import mongoose from "mongoose";
import { NextRequest, NextResponse } from "next/server";

import { authorizeExpenseRoute } from "@/app/api/expenses/_shared";
import ConnectDb from "@/db/connectDb";
import Expense from "@/db/models/Expense";
import PurchaseOrder from "@/db/models/PurchaseOrder";
import { expenseOcrWarnings } from "@/db/repository/expense-ocr-check";
import { createI18nKey } from "@/lib/i18n/messages";
import { internalError } from "@/lib/projects/http";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * GET /api/purchase-orders/[id]/supplier-invoices (expenses:view; automotive requirements §19): the supplier invoices
 * scanned from this purchase order (expense drafts read by the expense OCR, then completed in Expenses). Users who
 * only see their own expenses get only theirs.
 */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeExpenseRoute("view");
    if (!auth.success) return auth.response;
    const { id } = await params;
    const companyId = auth.context.user.companyId ?? "";
    const notFound = NextResponse.json({ success: false, message: createI18nKey("serverMessages.notFound") }, { status: 404 });
    if (!mongoose.isValidObjectId(id) || !mongoose.isValidObjectId(companyId)) return notFound;
    await ConnectDb();
    if (!(await PurchaseOrder.exists({ _id: id, companyId, deletedAt: null }))) return notFound;
    const filter: Record<string, unknown> = { companyId, purchaseOrderId: new mongoose.Types.ObjectId(id), deletedAt: { $in: [null, undefined] } };
    if (auth.context.accessScope.ownOnly) filter.createdBy = auth.context.accessScope.userId;
    const rows = await Expense.find(filter)
      .select("status ocrStatus supplierRef supplierId purchaseOrderId ocrText ocrExtraction amountExclVatCents amountInclVatCents expenseDate createdAt")
      .sort({ createdAt: -1 })
      .limit(50)
      .lean<Array<{ _id: mongoose.Types.ObjectId; status: string; ocrStatus?: string | null; supplierRef?: string | null; supplierId?: unknown; purchaseOrderId?: unknown; ocrText?: string | null; ocrExtraction?: unknown; amountExclVatCents?: number; amountInclVatCents?: number; expenseDate?: Date | null; createdAt: Date }>>();
    // Client report 27 Dec 2026 BUG-08: what does not look right on a document that is still a draft.
    const warnings = await expenseOcrWarnings(companyId, rows.filter((row) => row.status === "draft"));
    return NextResponse.json({
      success: true,
      items: rows.map((row) => ({
        _id: String(row._id),
        status: row.status,
        ocrStatus: row.ocrStatus ?? null,
        supplierRef: row.supplierRef ?? null,
        amountInclVatCents: row.amountInclVatCents ?? 0,
        expenseDate: row.expenseDate ? new Date(row.expenseDate).toISOString() : null,
        createdAt: new Date(row.createdAt).toISOString(),
        warnings: warnings.get(String(row._id)) ?? [],
      })),
    });
  } catch (error) {
    return internalError("GET /api/purchase-orders/[id]/supplier-invoices", error);
  }
}
