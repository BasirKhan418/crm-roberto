import { NextRequest, NextResponse } from "next/server";

import { listMovements } from "@/db/repository/material";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { createI18nKey } from "@/lib/i18n/messages";
import { costVisible } from "@/lib/materials/api";
import { accessibleProjectIds } from "@/lib/projects/access";
import { M06_MONEY_PATHS, stripMoney } from "@/lib/projects/financial-mask";
import { internalError } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { movementListQuerySchema } from "@/validators/material.schema";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * GET /api/materials/[id]/movements?type|page|limit (materials:view): the material's stock ledger, newest first
 * ({occurredAt:-1, _id:-1}). Field staff only see movements without a project or on their projects. Unit costs only
 * for callers who may see material costs.
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "materials", action: "view", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const parsed = movementListQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const projectIds = await accessibleProjectIds({ companyId: auth.companyObjectId, userId: auth.user.id, role: auth.user.role });
    const result = await listMovements({ companyId: auth.companyObjectId, id, query: parsed.data, projectIds });
    if (!result) return NextResponse.json({ success: false, message: createI18nKey("materials.notFound") }, { status: 404 });
    return NextResponse.json({ success: true, items: stripMoney(result.items, M06_MONEY_PATHS.stockMovement, await costVisible(auth)), pagination: result.pagination });
  } catch (error) {
    return internalError("GET /api/materials/[id]/movements", error);
  }
}
