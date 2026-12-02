import { NextRequest, NextResponse } from "next/server";

import { createPurchaseOrder, listPurchaseOrders } from "@/db/repository/purchase-order";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { costVisible, purchaseOrderActor } from "@/lib/materials/api";
import { M06_MONEY_PATHS, stripMoney, withoutHiddenMoney } from "@/lib/projects/financial-mask";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { createPurchaseOrderSchema, purchaseOrderListQuerySchema } from "@/validators/purchase-order.schema";

/** GET /api/purchase-orders?status|supplierId|projectId|page|limit (purchaseOrders:view): newest first; money per M06-D5. */
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "purchaseOrders", action: "view", feature: "construction" });
    if (!auth.success) return auth.response;
    const parsed = purchaseOrderListQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await listPurchaseOrders({ companyId: auth.companyObjectId, scope: auth.tenant, actor: await purchaseOrderActor(auth), query: parsed.data });
    return NextResponse.json({ success: true, items: stripMoney(result.items, M06_MONEY_PATHS.purchaseOrder, await costVisible(auth)), pagination: result.pagination });
  } catch (error) {
    return internalError("GET /api/purchase-orders", error);
  }
}

/**
 * POST /api/purchase-orders {supplierId, projectId?, lines[], expectedDeliveryDate?, deliveryAddress?, notes?}
 * (purchaseOrders:create): a draft with its number BC-YYYY-NNN allocated now; totals recomputed per line.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "purchaseOrders", action: "create", feature: "construction" });
    if (!auth.success) return auth.response;
    const parsed = createPurchaseOrderSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const canView = await costVisible(auth);
    const result = await createPurchaseOrder({ companyId: auth.companyObjectId, scope: auth.tenant, actor: await purchaseOrderActor(auth), input: withoutHiddenMoney(parsed.data, canView), ipAddress: getClientIp(request) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: stripMoney(result.data, M06_MONEY_PATHS.purchaseOrder, canView) }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/purchase-orders", error);
  }
}
