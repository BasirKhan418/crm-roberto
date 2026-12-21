import { NextRequest, NextResponse } from "next/server";

import { offerFileOf } from "@/db/repository/price-request";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { createI18nKey } from "@/lib/i18n/messages";
import { internalError } from "@/lib/projects/http";
import { authorizeFileDownload } from "@/lib/storage/authorize-file";

type RouteParams = { params: Promise<{ id: string; supplierId: string }> };

/** Client spec 21 Dec 2026 §5.3: GET the offer file attached to a supplier card (purchaseOrders:view): 302 to it. */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "purchaseOrders", action: "view", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id, supplierId } = await params;
    const file = await offerFileOf({ companyId: auth.companyObjectId, id, supplierId });
    if (!file) return NextResponse.json({ success: false, message: createI18nKey("purchasing.offer.fileNotFound") }, { status: 404 });
    const download = await authorizeFileDownload({ companyId: auth.companyId, fileRecord: { companyId: file.companyId }, key: file.key, fileName: file.fileName, contentType: file.contentType, disposition: "inline" });
    return download.response;
  } catch (error) {
    return internalError("GET /api/price-requests/[id]/suppliers/[supplierId]/offer/file", error);
  }
}
