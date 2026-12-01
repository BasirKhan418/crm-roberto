import { NextRequest, NextResponse } from "next/server";

import { getProjectProfitability } from "@/db/repository/profitability";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { createI18nKey } from "@/lib/i18n/messages";
import { profitabilityProjectAccess } from "@/lib/profitability/http";
import { internalError } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { projectProfitabilityQuerySchema } from "@/validators/profitability.schema";

type RouteParams = { params: Promise<{ id: string }> };

/** GET /api/projects/[id]/profitability?from&to (projectFinancials:view) → `{success, item}`. */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "projectFinancials", action: "view", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const parsed = projectProfitabilityQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const item = await getProjectProfitability({ companyId: auth.companyObjectId, access: await profitabilityProjectAccess(auth), id, range: parsed.data });
    if (!item) return NextResponse.json({ success: false, message: createI18nKey("projects.notFound") }, { status: 404 });
    return NextResponse.json({ success: true, item });
  } catch (error) {
    return internalError("GET /api/projects/[id]/profitability", error);
  }
}
