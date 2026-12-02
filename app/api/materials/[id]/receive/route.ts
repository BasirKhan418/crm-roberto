import { NextRequest, NextResponse } from "next/server";

import { receiveStock } from "@/db/repository/material";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { costVisible } from "@/lib/materials/api";
import { stripMoney, withoutHiddenMoney } from "@/lib/projects/financial-mask";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { receiveStockSchema } from "@/validators/material.schema";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * POST /api/materials/[id]/receive {quantity, unitCostExclTax?, note?} (materials:edit): receipt without a purchase
 * order (e.g. counter purchase). The unit cost is only accepted from callers who may see material costs.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "materials", action: "edit", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const parsed = receiveStockSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const canView = await costVisible(auth);
    const result = await receiveStock({ companyId: auth.companyObjectId, scope: auth.tenant, actorId: auth.user.id, id, input: withoutHiddenMoney(parsed.data, canView), ipAddress: getClientIp(request) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: stripMoney(result.data, [], canView) }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/materials/[id]/receive", error);
  }
}
