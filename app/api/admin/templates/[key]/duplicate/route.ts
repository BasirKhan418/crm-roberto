import { NextRequest, NextResponse } from "next/server";

import { getAdminSession } from "@/app/api/admin/_shared";
import { duplicateTemplate } from "@/db/repository/industry-templates";
import { readJsonBody, templateFailure, templateInternalError } from "@/lib/templates/http";
import { duplicateTemplateSchema, templateKeyParamsSchema } from "@/lib/templates/validate-template";
import { buildValidationError } from "@/utils/api/validation";

type RouteParams = { params: Promise<{ key: string }> };

/** POST /api/admin/templates/[key]/duplicate { key, name? } (Super Admin): a new industry from an existing one (unpublished, v1). */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const session = await getAdminSession();
    if (!session.success) return session.response;
    const parsedParams = templateKeyParamsSchema.safeParse(await params);
    if (!parsedParams.success) return NextResponse.json(buildValidationError(parsedParams.error), { status: 400 });
    const parsed = duplicateTemplateSchema.safeParse(await readJsonBody(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await duplicateTemplate({ sourceKey: parsedParams.data.key, key: parsed.data.key, name: parsed.data.name, adminId: session.admin.sub });
    if (!result.success) return templateFailure(result);
    return NextResponse.json({ success: true, item: result.data }, { status: 201 });
  } catch (error) {
    return templateInternalError("[POST /api/admin/templates/[key]/duplicate]", error);
  }
}
