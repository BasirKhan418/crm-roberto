import { NextRequest, NextResponse } from "next/server";

import { recordReceipt } from "@/db/repository/purchase-order";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { costVisible, purchaseOrderActor } from "@/lib/materials/api";
import { M06_MONEY_PATHS, stripMoney } from "@/lib/projects/financial-mask";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { receiptSchema } from "@/validators/purchase-order.schema";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * POST /api/purchase-orders/[id]/receipts {lines[{lineId, quantity}], note?, deliveryNoteMediaId?, receiptId?,
 * allowOverDelivery?} (purchaseOrders:edit; over-delivery also needs purchaseOrders:manage): records the delivery in
 * the stock ledger (+ automatic reservation for linked requirements), sent → partially_received → received.
 * 201 for a new receipt, 200 when the same receiptId was already recorded.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "purchaseOrders", action: "edit", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const parsed = receiptSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await recordReceipt({ companyId: auth.companyObjectId, scope: auth.tenant, actor: await purchaseOrderActor(auth), id, input: parsed.data, ipAddress: getClientIp(request) });
    if (!result.success) return failureResponse(result);
    const item = stripMoney(result.data.order, M06_MONEY_PATHS.purchaseOrder, await costVisible(auth));
    return NextResponse.json({ success: true, item }, { status: result.data.duplicate ? 200 : 201 });
  } catch (error) {
    return internalError("POST /api/purchase-orders/[id]/receipts", error);
  }
}
