/**
 * M06/B4: shared body of the purchase-order transition routes (submit / approve / reject / cancel), after the route
 * has authorized the call itself (authorizeCompanyRoute in each route file). Reject and cancel need a reason.
 */
import { NextRequest, NextResponse } from "next/server";

import { transitionPurchaseOrder } from "@/db/repository/purchase-order";
import { costVisible, purchaseOrderActor, type GrantedAccess } from "@/lib/materials/api";
import { M06_MONEY_PATHS, stripMoney } from "@/lib/projects/financial-mask";
import { failureResponse, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { reasonSchema } from "@/validators/purchase-order.schema";

export async function runPurchaseOrderTransition(
  request: NextRequest,
  auth: GrantedAccess,
  id: string,
  options: { action: "submit" | "approve" | "reject" | "cancel"; reason: boolean }
): Promise<NextResponse> {
  let input: { reason: string } | undefined;
  if (options.reason) {
    const parsed = reasonSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    input = parsed.data;
  }
  const result = await transitionPurchaseOrder({ companyId: auth.companyObjectId, scope: auth.tenant, actor: await purchaseOrderActor(auth), id, action: options.action, input, ipAddress: getClientIp(request) });
  if (!result.success) return failureResponse(result);
  return NextResponse.json({ success: true, item: stripMoney(result.data, M06_MONEY_PATHS.purchaseOrder, await costVisible(auth)) });
}
