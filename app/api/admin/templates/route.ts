import { NextRequest, NextResponse } from "next/server";

import { getAdminSession } from "@/app/api/admin/_shared";
import { createTemplate, listTemplatesForAdmin } from "@/db/repository/industry-templates";
import { readJsonBody, templateFailure, templateInternalError } from "@/lib/templates/http";
import { industryTemplateSchema } from "@/lib/templates/validate-template";
import { buildValidationError } from "@/utils/api/validation";

/** GET /api/admin/templates (Super Admin): every industry template (published or not) + how many companies use it. */
export async function GET() {
  try {
    const session = await getAdminSession();
    if (!session.success) return session.response;
    return NextResponse.json({ success: true, items: await listTemplatesForAdmin() });
  } catch (error) {
    return templateInternalError("[GET /api/admin/templates]", error);
  }
}

/** POST /api/admin/templates (Super Admin): a new template, validated with the M02 schemas, created unpublished (v1). */
export async function POST(request: NextRequest) {
  try {
    const session = await getAdminSession();
    if (!session.success) return session.response;
    const parsed = industryTemplateSchema.safeParse(await readJsonBody(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await createTemplate({ input: parsed.data, adminId: session.admin.sub });
    if (!result.success) return templateFailure(result);
    return NextResponse.json({ success: true, item: result.data }, { status: 201 });
  } catch (error) {
    return templateInternalError("[POST /api/admin/templates]", error);
  }
}
