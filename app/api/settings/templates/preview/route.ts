import { NextRequest, NextResponse } from "next/server";

import { previewTemplateForCompany } from "@/db/repository/industry-templates";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { readJsonBody, templateFailure, templateInternalError } from "@/lib/templates/http";
import { previewTemplateSchema } from "@/lib/templates/validate-template";
import { buildValidationError } from "@/utils/api/validation";

/**
 * POST /api/settings/templates/preview { key } (settings:view): what applying the published template would add /
 * skip / report as conflict for the caller's company, and the planHash to send to /apply. No writes.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "settings", action: "view" });
    if (!auth.success) return auth.response;
    const parsed = previewTemplateSchema.safeParse(await readJsonBody(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await previewTemplateForCompany({ companyId: auth.companyObjectId, key: parsed.data.key, publishedOnly: true });
    if (!result.success) return templateFailure(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return templateInternalError("[POST /api/settings/templates/preview]", error);
  }
}
