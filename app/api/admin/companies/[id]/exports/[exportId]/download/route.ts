import { NextRequest, NextResponse } from "next/server";

import { getAdminSession } from "@/app/api/admin/_shared";
import { getCompanyExportDownloadUrl } from "@/db/repository/company-exports";
import { exportRequestNow } from "@/lib/exports/http";
import { createI18nKey } from "@/lib/i18n/messages";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { companyExportParamsSchema } from "@/validators/company-export.schema";

type RouteParams = { params: Promise<{ id: string; exportId: string }> };

/**
 * GET /api/admin/companies/[id]/exports/[exportId]/download (Super Admin) → 302 to a presigned URL valid 300 s
 * (M10-D4). 404 when the export is unknown, belongs to another company, is not ready or has expired. Audited
 * (company_export.downloaded). The response never contains the storage key.
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const session = await getAdminSession();
    if (!session.success) return session.response;
    const parsed = companyExportParamsSchema.safeParse(await params);
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const url = await getCompanyExportDownloadUrl({
      companyId: parsed.data.id,
      exportId: parsed.data.exportId,
      adminId: session.admin.sub,
      ipAddress: getClientIp(request),
      now: exportRequestNow(request),
    });
    if (!url) return NextResponse.json({ success: false, message: createI18nKey("adminCompanyExport.errors.notAvailable") }, { status: 404 });
    const response = NextResponse.redirect(url, 302);
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch (error) {
    console.error("[GET /api/admin/companies/[id]/exports/[exportId]/download]", error);
    return NextResponse.json({ success: false, message: createI18nKey("adminCompanyExport.errors.internal") }, { status: 500 });
  }
}
