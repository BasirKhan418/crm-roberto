import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { WORKSHOP_ORDER_VIEWS, workshopOrders } from "@/db/repository/workshop";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { usesVehiclesCompany } from "@/lib/industry/company-industry";
import { createI18nKey } from "@/lib/i18n/messages";
import { accessibleProjectIds } from "@/lib/projects/access";
import { internalError } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";

const querySchema = z.object({ view: z.enum(WORKSHOP_ORDER_VIEWS) }).strip();

/**
 * GET /api/workshop/orders?view=reception|tracking|quality (projects:view, garage trades): the repair orders of the
 * workshop lists of the garage menu (automotive requirements §1, §6, §7, §14). Field staff see only their own orders;
 * other trades get 404.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "projects", action: "view", feature: "construction" });
    if (!auth.success) return auth.response;
    if (!(await usesVehiclesCompany(auth.companyObjectId))) return NextResponse.json({ success: false, message: createI18nKey("projects.notFound") }, { status: 404 });
    const parsed = querySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const projectIds = await accessibleProjectIds({ companyId: auth.companyObjectId, userId: auth.user.id, role: auth.user.role });
    const items = await workshopOrders({ companyId: auth.companyObjectId, view: parsed.data.view, projectIds });
    return NextResponse.json({ success: true, items });
  } catch (error) {
    return internalError("GET /api/workshop/orders", error);
  }
}
