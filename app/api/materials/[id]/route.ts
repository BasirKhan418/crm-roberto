import { NextRequest, NextResponse } from "next/server";

import { deleteMaterial, getMaterial, updateMaterial } from "@/db/repository/material";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { createI18nKey } from "@/lib/i18n/messages";
import { costVisible } from "@/lib/materials/api";
import { M06_MONEY_PATHS, stripMoney, withoutHiddenMoney } from "@/lib/projects/financial-mask";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { updateMaterialSchema } from "@/validators/material.schema";

type RouteParams = { params: Promise<{ id: string }> };

/** GET /api/materials/[id] (materials:view): one material with its stock; another company's id → 404. */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "materials", action: "view", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const item = await getMaterial({ companyId: auth.companyObjectId, scope: auth.tenant, id });
    if (!item) return NextResponse.json({ success: false, message: createI18nKey("materials.notFound") }, { status: 404 });
    return NextResponse.json({ success: true, item: stripMoney(item, M06_MONEY_PATHS.material, await costVisible(auth)) });
  } catch (error) {
    return internalError("GET /api/materials/[id]", error);
  }
}

/** PATCH /api/materials/[id] (materials:edit): catalogue fields (audited diff); stock never changes here. */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "materials", action: "edit", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const parsed = updateMaterialSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const canView = await costVisible(auth);
    const result = await updateMaterial({ companyId: auth.companyObjectId, scope: auth.tenant, actorId: auth.user.id, id, input: withoutHiddenMoney(parsed.data, canView), ipAddress: getClientIp(request) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: stripMoney(result.data, M06_MONEY_PATHS.material, canView) });
  } catch (error) {
    return internalError("PATCH /api/materials/[id]", error);
  }
}

/** DELETE /api/materials/[id] (materials:delete): soft delete; 409 while stock, requirements or open orders remain. */
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "materials", action: "delete", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const result = await deleteMaterial({ companyId: auth.companyObjectId, actorId: auth.user.id, id, ipAddress: getClientIp(request) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("DELETE /api/materials/[id]", error);
  }
}
