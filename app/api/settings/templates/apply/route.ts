import { NextRequest, NextResponse } from "next/server";

import { applyTemplateToCompany } from "@/db/repository/industry-templates";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { createI18nKey } from "@/lib/i18n/messages";
import { normalizeRole } from "@/lib/permissions";
import { readJsonBody, templateFailure, templateInternalError } from "@/lib/templates/http";
import { applyTemplateSchema } from "@/lib/templates/validate-template";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";

/**
 * POST /api/settings/templates/apply { key, planHash } (settings:manage AND the administrator role): applies the
 * published template to the caller's company in one transaction, additions only. planHash must be the one of the
 * preview the user confirmed → else 409 templates.errors.planChanged ("Template changed, preview again").
 * Applying the same template version again writes nothing (`applied: false`).
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "settings", action: "manage" });
    if (!auth.success) return auth.response;
    const role = normalizeRole(auth.user.role);
    if (role !== "administrator" && role !== "super_admin") {
      return NextResponse.json({ success: false, message: createI18nKey("templates.errors.administratorOnly") }, { status: 403 });
    }
    const parsed = applyTemplateSchema.safeParse(await readJsonBody(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await applyTemplateToCompany({
      companyId: auth.companyObjectId,
      key: parsed.data.key,
      publishedOnly: true,
      expectedPlanHash: parsed.data.planHash,
      actorId: auth.user.id,
      ipAddress: getClientIp(request),
    });
    if (!result.success) return templateFailure(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return templateInternalError("[POST /api/settings/templates/apply]", error);
  }
}
