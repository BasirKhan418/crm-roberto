import { NextRequest, NextResponse } from "next/server";

import { createMaterial, listMaterials, materialFilterOptions } from "@/db/repository/material";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { costVisible } from "@/lib/materials/api";
import { M06_MONEY_PATHS, stripMoney, withoutHiddenMoney } from "@/lib/projects/financial-mask";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { createMaterialSchema, materialListQuerySchema } from "@/validators/material.schema";

/**
 * GET /api/materials?search|category|supplierId|isActive|lowStock|sort|page|limit (materials:view, feature construction):
 * the company's materials with their stock (on hand, reserved, available). Purchase prices only for callers who may
 * see material costs (M06-D5).
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "materials", action: "view", feature: "construction" });
    if (!auth.success) return auth.response;
    const parsed = materialListQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const [result, filters] = await Promise.all([
      listMaterials({ companyId: auth.companyObjectId, scope: auth.tenant, query: parsed.data }),
      // Client spec 21 Dec 2026 §5.1: the supplier and category filters list what the materials use.
      materialFilterOptions({ companyId: auth.companyObjectId, scope: auth.tenant }),
    ]);
    return NextResponse.json({ success: true, items: stripMoney(result.items, M06_MONEY_PATHS.material, await costVisible(auth)), pagination: result.pagination, filters });
  } catch (error) {
    return internalError("GET /api/materials", error);
  }
}

/** POST /api/materials (materials:create): a material; stock starts at 0 (only the ledger moves stock). */
export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "materials", action: "create", feature: "construction" });
    if (!auth.success) return auth.response;
    const parsed = createMaterialSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const canView = await costVisible(auth);
    const result = await createMaterial({ companyId: auth.companyObjectId, scope: auth.tenant, actorId: auth.user.id, input: withoutHiddenMoney(parsed.data, canView), ipAddress: getClientIp(request) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: stripMoney(result.data, M06_MONEY_PATHS.material, canView) }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/materials", error);
  }
}
