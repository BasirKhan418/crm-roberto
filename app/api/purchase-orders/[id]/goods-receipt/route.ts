import { NextRequest, NextResponse } from "next/server";

import { createI18nKey } from "@/lib/i18n/messages";
import { costVisible } from "@/lib/materials/api";
import { M06_MONEY_PATHS, stripMoney } from "@/lib/projects/financial-mask";
import { failureResponse, internalError } from "@/lib/projects/http";
import { readGoodsReceiptForm, recordGoodsReceipt } from "@/lib/purchasing/goods-receipt";
import { authorizeGoodsReceipt } from "@/lib/purchasing/receipt-access";
import { getClientIp } from "@/utils/api/request";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * Client spec 21 Dec 2026 §5.5: POST /api/purchase-orders/[id]/goods-receipt (multipart: photo, signature (PNG data
 * URL), condition complete|missing|damaged, remark, lines JSON [{lineId, quantity}], signedByName?, receiptId?).
 * purchaseOrders:edit, or field staff for an order delivered to one of their sites. 201 new receipt, 200 same receiptId.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const access = await authorizeGoodsReceipt();
    if (!access.ok) return access.response;
    const { id } = await params;
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      return NextResponse.json({ success: false, message: createI18nKey("purchasing.receipt.photoRequired"), field: "photo" }, { status: 400 });
    }
    const result = await recordGoodsReceipt({ companyId: access.auth.companyObjectId, scope: access.auth.tenant, actor: access.actor, orderId: id, form: readGoodsReceiptForm(form), siteOnly: access.siteOnly, ipAddress: getClientIp(request) });
    if (!result.success) return failureResponse(result);
    const item = stripMoney(result.data.order, M06_MONEY_PATHS.purchaseOrder, await costVisible(access.auth));
    return NextResponse.json({ success: true, item }, { status: result.data.duplicate ? 200 : 201 });
  } catch (error) {
    return internalError("POST /api/purchase-orders/[id]/goods-receipt", error);
  }
}
