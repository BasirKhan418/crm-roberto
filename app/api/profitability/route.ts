import { NextRequest, NextResponse } from "next/server";

import { getProfitabilityReport } from "@/db/repository/profitability";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { profitabilityProjectAccess } from "@/lib/profitability/http";
import { internalError } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { profitabilityQuerySchema } from "@/validators/profitability.schema";

/**
 * GET /api/profitability?groupBy=project|client|month&from&to (projectFinancials:view)
 * → `{success, groupBy, range, items, totals}` (not paginated: one row per project, client or month).
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "projectFinancials", action: "view", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const parsed = profitabilityQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const { groupBy, from, to } = parsed.data;
    const report = await getProfitabilityReport({
      companyId: auth.companyObjectId,
      access: await profitabilityProjectAccess(auth),
      groupBy,
      range: { ...(from ? { from } : {}), ...(to ? { to } : {}) },
    });
    return NextResponse.json({ success: true, ...report });
  } catch (error) {
    return internalError("GET /api/profitability", error);
  }
}
