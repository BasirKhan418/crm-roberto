import { NextRequest, NextResponse } from "next/server";

import { setUserHourlyCostRate } from "@/db/repository/profitability";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { canViewProjectFinancials } from "@/lib/financials/access";
import { stripFinancials } from "@/lib/financials/strip";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { costRateSchema } from "@/validators/profitability.schema";

type RouteParams = { params: Promise<{ id: string }> };

/** PATCH /api/settings/users/[id]/cost-rate `{hourlyCostRate: number|null}` (settings:manage, businessCenter). Audited. */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "settings", action: "manage", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const parsed = costRateSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await setUserHourlyCostRate({
      companyId: auth.companyObjectId,
      actorId: auth.user.id,
      userId: id,
      hourlyCostRate: parsed.data.hourlyCostRate,
      ipAddress: getClientIp(request),
    });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: stripFinancials("user", result.data, await canViewProjectFinancials(auth)) });
  } catch (error) {
    return internalError("PATCH /api/settings/users/[id]/cost-rate", error);
  }
}
