import { NextRequest, NextResponse } from "next/server";

import { getCompanyModulesView, updateHiddenModules } from "@/db/repository/company-modules";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { normalizeRole } from "@/lib/permissions";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { updateHiddenModulesSchema } from "@/validators/company-modules.schema";
import { createI18nKey } from "@/lib/i18n/messages";

/**
 * GET /api/settings/modules (company, settings:view): the company's modules (public / company-specific + entitled;
 * name, category, entitled, hidden, reason, readOnly, includedInPlan, isAddon) and its licence (plan, status, dates,
 * limits, usage). M09/B5.
 */
export async function GET() {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "settings", action: "view" });
    if (!auth.success) return auth.response;
    const item = await getCompanyModulesView(auth.companyObjectId);
    if (!item) return NextResponse.json({ success: false, message: createI18nKey("serverMessages.companyNotFound") }, { status: 404 });
    return NextResponse.json({ success: true, item });
  } catch (error) {
    console.error("[GET /api/settings/modules]", error);
    return NextResponse.json({ success: false, message: createI18nKey("serverMessages.internalError") }, { status: 500 });
  }
}

/**
 * PATCH /api/settings/modules (company, settings:manage, administrator only): { hiddenModuleKeys } — hides entitled
 * non-core modules from the company's menus (hidden ≠ disabled: the API stays allowed). Audited. M09/B5.
 */
export async function PATCH(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "settings", action: "manage" });
    if (!auth.success) return auth.response;
    const role = normalizeRole(auth.user.role);
    if (role !== "administrator" && role !== "super_admin") {
      return NextResponse.json({ success: false, message: "Forbidden" }, { status: 403 });
    }
    const body = await request.json().catch(() => null);
    const parsed = updateHiddenModulesSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await updateHiddenModules({
      companyId: auth.companyObjectId,
      hiddenModuleKeys: parsed.data.hiddenModuleKeys,
      actorId: auth.user.id,
      ipAddress: getClientIp(request),
    });
    if (!result.success) return NextResponse.json({ success: false, message: result.message, field: result.field }, { status: result.status });
    return NextResponse.json({ success: true, item: result.view });
  } catch (error) {
    console.error("[PATCH /api/settings/modules]", error);
    return NextResponse.json({ success: false, message: createI18nKey("serverMessages.internalError") }, { status: 500 });
  }
}
