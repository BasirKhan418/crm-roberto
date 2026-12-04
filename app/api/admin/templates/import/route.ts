import { NextRequest, NextResponse } from "next/server";

import { getAdminSession } from "@/app/api/admin/_shared";
import { importTemplate } from "@/db/repository/industry-templates";
import { readJsonBody, templateFailure, templateInternalError } from "@/lib/templates/http";
import { importTemplateSchema } from "@/lib/templates/validate-template";
import { buildValidationError } from "@/utils/api/validation";

/** POST /api/admin/templates/import { template, key? } (Super Admin): an exported JSON, validated, created unpublished (v1). */
export async function POST(request: NextRequest) {
  try {
    const session = await getAdminSession();
    if (!session.success) return session.response;
    const parsed = importTemplateSchema.safeParse(await readJsonBody(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await importTemplate({ template: parsed.data.template, key: parsed.data.key, adminId: session.admin.sub });
    if (!result.success) return templateFailure(result);
    return NextResponse.json({ success: true, item: result.data }, { status: 201 });
  } catch (error) {
    return templateInternalError("[POST /api/admin/templates/import]", error);
  }
}
