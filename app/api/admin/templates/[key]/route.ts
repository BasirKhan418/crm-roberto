import { NextRequest, NextResponse } from "next/server";

import { getAdminSession } from "@/app/api/admin/_shared";
import { getTemplate, updateTemplate } from "@/db/repository/industry-templates";
import { createI18nKey } from "@/lib/i18n/messages";
import { readJsonBody, templateFailure, templateInternalError } from "@/lib/templates/http";
import { templateKeyParamsSchema, updateIndustryTemplateSchema } from "@/lib/templates/validate-template";
import { buildValidationError } from "@/utils/api/validation";

type RouteParams = { params: Promise<{ key: string }> };

/** GET /api/admin/templates/[key] (Super Admin): the whole template. */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const session = await getAdminSession();
    if (!session.success) return session.response;
    const parsed = templateKeyParamsSchema.safeParse(await params);
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const item = await getTemplate(parsed.data.key);
    if (!item) return NextResponse.json({ success: false, message: createI18nKey("templates.errors.notFound") }, { status: 404 });
    return NextResponse.json({ success: true, item });
  } catch (error) {
    return templateInternalError("[GET /api/admin/templates/[key]]", error);
  }
}

/**
 * PATCH /api/admin/templates/[key] (Super Admin): content parts and/or isPublished. The merged template is validated
 * again; the version is bumped when content changes or it is published while companies use the current version.
 */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const session = await getAdminSession();
    if (!session.success) return session.response;
    const parsedParams = templateKeyParamsSchema.safeParse(await params);
    if (!parsedParams.success) return NextResponse.json(buildValidationError(parsedParams.error), { status: 400 });
    const parsed = updateIndustryTemplateSchema.safeParse(await readJsonBody(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await updateTemplate({ key: parsedParams.data.key, input: parsed.data, adminId: session.admin.sub });
    if (!result.success) return templateFailure(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return templateInternalError("[PATCH /api/admin/templates/[key]]", error);
  }
}
