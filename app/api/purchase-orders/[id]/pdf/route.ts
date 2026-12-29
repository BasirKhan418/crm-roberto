import { NextRequest, NextResponse } from "next/server";

import { findPurchaseOrderPdf } from "@/db/repository/purchase-order";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { createI18nKey } from "@/lib/i18n/messages";
import { purchaseOrderActor } from "@/lib/materials/api";
import { internalError } from "@/lib/projects/http";
import { authorizeFileDownload } from "@/lib/storage/authorize-file";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * GET /api/purchase-orders/[id]/pdf (purchaseOrders:view): 302 to a presigned URL (≤ 300 s) of the PDF rendered at the
 * last send. No PDF yet, another company's order or an unknown id → 404. The storage key is never returned.
 */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "purchaseOrders", action: "view", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const pdf = await findPurchaseOrderPdf(auth.companyObjectId, await purchaseOrderActor(auth), id, auth.tenant);
    if (!pdf) return NextResponse.json({ success: false, message: createI18nKey("purchaseOrders.pdfNotFound") }, { status: 404 });
    const download = await authorizeFileDownload({ companyId: auth.companyId, fileRecord: { companyId: pdf.companyId }, key: pdf.key, fileName: pdf.fileName, contentType: "application/pdf", disposition: "inline" });
    return download.response;
  } catch (error) {
    return internalError("GET /api/purchase-orders/[id]/pdf", error);
  }
}
