import { NextRequest, NextResponse } from "next/server";

import { deletePurchaseOrder, findPurchaseOrder, serializeOrder, updatePurchaseOrder } from "@/db/repository/purchase-order";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { createI18nKey } from "@/lib/i18n/messages";
import { costVisible, purchaseOrderActor } from "@/lib/materials/api";
import { M06_MONEY_PATHS, stripMoney, withoutHiddenMoney } from "@/lib/projects/financial-mask";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { updatePurchaseOrderSchema } from "@/validators/purchase-order.schema";

type RouteParams = { params: Promise<{ id: string }> };

/** GET /api/purchase-orders/[id] (purchaseOrders:view): the order with lines, receipts, risk flags; never the PDF key. */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "purchaseOrders", action: "view", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const row = await findPurchaseOrder(auth.companyObjectId, await purchaseOrderActor(auth), id);
    if (!row) return NextResponse.json({ success: false, message: createI18nKey("purchaseOrders.notFound") }, { status: 404 });
    const item = await serializeOrder(auth.companyObjectId, auth.tenant, row);
    return NextResponse.json({ success: true, item: stripMoney(item, M06_MONEY_PATHS.purchaseOrder, await costVisible(auth)) });
  } catch (error) {
    return internalError("GET /api/purchase-orders/[id]", error);
  }
}

/** PATCH /api/purchase-orders/[id] (purchaseOrders:edit): draft only (409 otherwise); lines recomputed server-side. */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "purchaseOrders", action: "edit", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const parsed = updatePurchaseOrderSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const canView = await costVisible(auth);
    const result = await updatePurchaseOrder({ companyId: auth.companyObjectId, scope: auth.tenant, actor: await purchaseOrderActor(auth), id, input: withoutHiddenMoney(parsed.data, canView), ipAddress: getClientIp(request) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: stripMoney(result.data, M06_MONEY_PATHS.purchaseOrder, canView) });
  } catch (error) {
    return internalError("PATCH /api/purchase-orders/[id]", error);
  }
}

/** DELETE /api/purchase-orders/[id] (purchaseOrders:delete): draft only, soft delete; the number is never reused. */
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "purchaseOrders", action: "delete", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const result = await deletePurchaseOrder({ companyId: auth.companyObjectId, actor: await purchaseOrderActor(auth), id, ipAddress: getClientIp(request) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("DELETE /api/purchase-orders/[id]", error);
  }
}
