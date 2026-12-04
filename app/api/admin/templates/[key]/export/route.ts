import { NextRequest, NextResponse } from "next/server";

import { getAdminSession } from "@/app/api/admin/_shared";
import { exportTemplate } from "@/db/repository/industry-templates";
import { createI18nKey } from "@/lib/i18n/messages";
import { templateInternalError } from "@/lib/templates/http";
import { templateKeyParamsSchema } from "@/lib/templates/validate-template";
import { buildValidationError } from "@/utils/api/validation";

type RouteParams = { params: Promise<{ key: string }> };

/** GET /api/admin/templates/[key]/export (Super Admin): the template as a JSON download (accepted by import). */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const session = await getAdminSession();
    if (!session.success) return session.response;
    const parsed = templateKeyParamsSchema.safeParse(await params);
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const document = await exportTemplate(parsed.data.key);
    if (!document) return NextResponse.json({ success: false, message: createI18nKey("templates.errors.notFound") }, { status: 404 });
    return new NextResponse(JSON.stringify(document, null, 2), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="industry-template-${parsed.data.key}.json"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return templateInternalError("[GET /api/admin/templates/[key]/export]", error);
  }
}
