import { NextRequest, NextResponse } from "next/server";

import { createI18nKey } from "@/lib/i18n/messages";
import { internalError } from "@/lib/projects/http";
import { receiptFile } from "@/lib/purchasing/goods-receipt";
import { authorizeGoodsReceipt } from "@/lib/purchasing/receipt-access";
import { authorizeFileDownload } from "@/lib/storage/authorize-file";

type RouteParams = { params: Promise<{ id: string; receiptId: string }> };

/**
 * Client spec 21 Dec 2026 §5.5: GET the receiver's finger signature of a goods receipt (same access as recording it): 302 to a
 * short-lived URL. Unknown order / receipt or nothing stored → 404. The storage key is never returned.
 */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const access = await authorizeGoodsReceipt();
    if (!access.ok) return access.response;
    const { id, receiptId } = await params;
    const file = await receiptFile({ companyId: access.auth.companyObjectId, actor: access.actor, orderId: id, receiptId, kind: "signature" });
    if (!file) return NextResponse.json({ success: false, message: createI18nKey("purchasing.receipt.fileNotFound") }, { status: 404 });
    const download = await authorizeFileDownload({ companyId: access.auth.companyId, fileRecord: { companyId: access.auth.companyObjectId }, key: file.key, fileName: file.fileName, contentType: file.contentType, disposition: "inline" });
    return download.response;
  } catch (error) {
    return internalError("GET /api/purchase-orders/[id]/receipts/[receiptId]/signature", error);
  }
}
