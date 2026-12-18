import { NextRequest, NextResponse } from "next/server";

import { workshopBoard } from "@/db/repository/workshop";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { usesVehiclesCompany } from "@/lib/industry/company-industry";
import { createI18nKey } from "@/lib/i18n/messages";
import { accessibleProjectIds } from "@/lib/projects/access";
import { internalError } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { workshopBoardQuerySchema } from "@/validators/workshop.schema";

/**
 * GET /api/workshop/board?from=&to= (planning:view, garage trades): resources × period with the repair orders in the
 * workshop and the garage appointments (automotive requirements §5). Field staff see only their own orders and the
 * appointments they attend; other trades get 404.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "planning", action: "view", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    if (!(await usesVehiclesCompany(auth.companyObjectId))) return NextResponse.json({ success: false, message: createI18nKey("projects.notFound") }, { status: 404 });
    const parsed = workshopBoardQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const projectIds = await accessibleProjectIds({ companyId: auth.companyObjectId, userId: auth.user.id, role: auth.user.role });
    const board = await workshopBoard({ companyId: auth.companyObjectId, ...parsed.data, projectIds, userId: auth.user.id });
    return NextResponse.json({ success: true, ...board });
  } catch (error) {
    return internalError("GET /api/workshop/board", error);
  }
}
