import { NextRequest, NextResponse } from "next/server";

import { sendPurchaseOrderToSupplier } from "@/db/repository/purchase-order";
import { recordTrialEmails, trialEmailPrecheck } from "@/db/repository/trial";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { costVisible, purchaseOrderActor } from "@/lib/materials/api";
import { M06_MONEY_PATHS, stripMoney } from "@/lib/projects/financial-mask";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { sendPurchaseOrderSchema } from "@/validators/purchase-order.schema";

type RouteParams = { params: Promise<{ id: string }> };

export const maxDuration = 60;

/**
 * POST /api/purchase-orders/[id]/send {recipients? (default: the supplier's email), message?, resend?}
 * (purchaseOrders:edit): approved → sent. Renders the PDF, stores it, emails it (EN/FR by the company owner's locale)
 * with the PDF attached. Already sent → 409 unless resend: true. No recipient at all → 400 recipients.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "purchaseOrders", action: "edit", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const parsed = sendPurchaseOrderSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const trialLimited = await trialEmailPrecheck(auth.companyId);
    if (trialLimited) return trialLimited;
    const result = await sendPurchaseOrderToSupplier({ companyId: auth.companyObjectId, scope: auth.tenant, actor: await purchaseOrderActor(auth), id, input: parsed.data, ipAddress: getClientIp(request) });
    if (!result.success) return failureResponse(result);
    await recordTrialEmails(auth.companyId);
    return NextResponse.json({ success: true, item: stripMoney(result.data, M06_MONEY_PATHS.purchaseOrder, await costVisible(auth)) });
  } catch (error) {
    return internalError("POST /api/purchase-orders/[id]/send", error);
  }
}
