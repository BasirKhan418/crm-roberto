import { NextRequest, NextResponse } from "next/server";

import { setUserPriceVisibility } from "@/db/repository/profitability";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { priceVisibilitySchema } from "@/validators/profitability.schema";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * Client spec 21 Dec 2026 §3.4: PATCH /api/settings/users/[id]/price-visibility `{canSeePrices: false|null}`
 * (settings:manage). false = this user never sees project prices; null = the role decides. Audited.
 */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "settings", action: "manage" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const parsed = priceVisibilitySchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await setUserPriceVisibility({
      companyId: auth.companyObjectId,
      actorId: auth.user.id,
      userId: id,
      canSeePrices: parsed.data.canSeePrices,
      ipAddress: getClientIp(request),
    });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("PATCH /api/settings/users/[id]/price-visibility", error);
  }
}
