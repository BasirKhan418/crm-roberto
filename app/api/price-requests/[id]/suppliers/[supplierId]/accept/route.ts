import { NextRequest, NextResponse } from "next/server";

import { acceptOffer } from "@/db/repository/price-request";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { costVisible, purchaseOrderActor } from "@/lib/materials/api";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { acceptOfferSchema } from "@/validators/price-request.schema";

type RouteParams = { params: Promise<{ id: string; supplierId: string }> };

/**
 * Client spec 21 Dec 2026 §5.3: POST {declineOthers?, deliveryTarget?, expectedDeliveryDate?} — accept this supplier's
 * offer: the purchase order is created, approved by this decision and e-mailed (« Nous acceptons votre offre avec
 * effet immédiat » + PDF); the other suppliers get the refusal unless declineOthers is false. purchaseOrders:manage
 * (the purchase decision).
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "purchaseOrders", action: "manage", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id, supplierId } = await params;
    const parsed = acceptOfferSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await acceptOffer({ companyId: auth.companyObjectId, scope: auth.tenant, actor: await purchaseOrderActor(auth), id, supplierId, input: parsed.data, withPrices: await costVisible(auth), ipAddress: getClientIp(request) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data.request, purchaseOrderId: result.data.purchaseOrderId, declined: result.data.declined, orderEmailFailed: result.data.orderEmailFailed, declineEmailsFailed: result.data.declineEmailsFailed });
  } catch (error) {
    return internalError("POST /api/price-requests/[id]/suppliers/[supplierId]/accept", error);
  }
}
