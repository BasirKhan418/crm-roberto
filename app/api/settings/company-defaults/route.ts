import { NextRequest, NextResponse } from "next/server";

import { getCompanySettingsView, updateCompanySettingsSections } from "@/db/repository/company-settings";
import { EMAIL_TEMPLATE_VARIABLES } from "@/lib/company-settings/templates";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError, readJson, repositoryFailure } from "@/lib/custom-fields/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { collectUnknownTemplateVariables, updateCompanySettingsSchema } from "@/validators/company-settings.schema";

/**
 * M02/B6: company defaults (payment terms, VAT), document texts and email templates.
 * GET settings:view, PUT settings:manage (partial update). The 400 for unknown template variables
 * also carries `unknownVariables` ({ "<field path>": ["name", …] }).
 */
export async function GET() {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "settings", action: "view" });
    if (!auth.success) return auth.response;

    const view = await getCompanySettingsView(auth.companyObjectId);
    return NextResponse.json({ success: true, ...view, variables: EMAIL_TEMPLATE_VARIABLES });
  } catch (error) {
    return internalError("[GET /api/settings/company-defaults]", error);
  }
}

export async function PUT(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "settings", action: "manage" });
    if (!auth.success) return auth.response;

    const body = await readJson(request);
    const parsed = updateCompanySettingsSchema.safeParse(body);
    if (!parsed.success) {
      const unknownVariables = collectUnknownTemplateVariables(body);
      return NextResponse.json(
        { ...buildValidationError(parsed.error), ...(Object.keys(unknownVariables).length ? { unknownVariables } : {}) },
        { status: 400 }
      );
    }

    const result = await updateCompanySettingsSections({
      companyId: auth.companyObjectId,
      userId: auth.user.id,
      payload: parsed.data,
      ipAddress: getClientIp(request),
    });
    if (!result.success) return repositoryFailure(result);
    return NextResponse.json({ success: true, ...result.data, variables: EMAIL_TEMPLATE_VARIABLES });
  } catch (error) {
    return internalError("[PUT /api/settings/company-defaults]", error);
  }
}
