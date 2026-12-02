import { NextRequest, NextResponse } from "next/server";

import { closeShort } from "@/db/repository/purchase-order";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { runDeliveryRiskPassForCompany } from "@/lib/cron/delivery-risk-pass";
import { costVisible, purchaseOrderActor } from "@/lib/materials/api";
import { M06_MONEY_PATHS, stripMoney } from "@/lib/projects/financial-mask";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { reasonSchema } from "@/validators/purchase-order.schema";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * POST /api/purchase-orders/[id]/close-short {reason} (purchaseOrders:manage): the supplier will not deliver the rest:
 * sent / partially_received → received with the risk flag short_delivery; the missing quantities become shortages again
 * on the linked requirements. The managers are told at once (delivery_risk, deduplicated with the cron pass).
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "purchaseOrders", action: "manage", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const parsed = reasonSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await closeShort({ companyId: auth.companyObjectId, scope: auth.tenant, actor: await purchaseOrderActor(auth), id, input: parsed.data, ipAddress: getClientIp(request) });
    if (!result.success) return failureResponse(result);
    await runDeliveryRiskPassForCompany({ companyId: auth.companyObjectId, featureFlags: auth.company.featureFlags, now: new Date() }).catch((error) => console.error("[close-short] risk notification failed", error));
    return NextResponse.json({ success: true, item: stripMoney(result.data, M06_MONEY_PATHS.purchaseOrder, await costVisible(auth)) });
  } catch (error) {
    return internalError("POST /api/purchase-orders/[id]/close-short", error);
  }
}
