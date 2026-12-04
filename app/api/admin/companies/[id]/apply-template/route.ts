import { NextRequest, NextResponse } from "next/server";

import { getAdminSession } from "@/app/api/admin/_shared";
import { applyTemplateToCompany, previewTemplateForCompany } from "@/db/repository/industry-templates";
import { readJsonBody, templateFailure, templateInternalError } from "@/lib/templates/http";
import { adminApplyTemplateSchema } from "@/lib/templates/validate-template";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { companyIdParamsSchema } from "@/validators/super-admin.schema";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * POST /api/admin/companies/[id]/apply-template { key, dryRun = true, planHash? } (Super Admin).
 * dryRun → the plan + planHash (no writes); otherwise the template (published or not) is applied in one transaction
 * (additions only; planHash, when given, must match → else 409). The company comes from the URL only.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const session = await getAdminSession();
    if (!session.success) return session.response;
    const parsedParams = companyIdParamsSchema.safeParse(await params);
    if (!parsedParams.success) return NextResponse.json(buildValidationError(parsedParams.error), { status: 400 });
    const parsed = adminApplyTemplateSchema.safeParse(await readJsonBody(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const { key, dryRun, planHash } = parsed.data;
    if (dryRun) {
      const preview = await previewTemplateForCompany({ companyId: parsedParams.data.id, key, publishedOnly: false });
      if (!preview.success) return templateFailure(preview);
      return NextResponse.json({ success: true, item: preview.data });
    }
    const result = await applyTemplateToCompany({
      companyId: parsedParams.data.id,
      key,
      publishedOnly: false,
      expectedPlanHash: planHash ?? null,
      actorId: session.admin.sub,
      ipAddress: getClientIp(request),
    });
    if (!result.success) return templateFailure(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return templateInternalError("[POST /api/admin/companies/[id]/apply-template]", error);
  }
}
