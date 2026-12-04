import { NextRequest, NextResponse } from "next/server";

import { getAdminSession } from "@/app/api/admin/_shared";
import { listCompanyExports, requestCompanyExport } from "@/db/repository/company-exports";
import { scheduleCompanyExport } from "@/lib/exports/company-export-queue";
import { exportRequestNow } from "@/lib/exports/http";
import { createI18nKey } from "@/lib/i18n/messages";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { requestCompanyExportSchema } from "@/validators/company-export.schema";
import { companyIdParamsSchema } from "@/validators/super-admin.schema";

type RouteParams = { params: Promise<{ id: string }> };

const internalError = () => NextResponse.json({ success: false, message: createI18nKey("adminCompanyExport.errors.internal") }, { status: 500 });

/** GET /api/admin/companies/[id]/exports (Super Admin): latest 20 exports of the company; never storage keys. */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const session = await getAdminSession();
    if (!session.success) return session.response;
    const parsed = companyIdParamsSchema.safeParse(await params);
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const items = await listCompanyExports(parsed.data.id, exportRequestNow(request));
    if (!items) return NextResponse.json({ success: false, message: createI18nKey("adminCompanyExport.errors.companyNotFound") }, { status: 404 });
    return NextResponse.json({ success: true, items });
  } catch (error) {
    console.error("[GET /api/admin/companies/[id]/exports]", error);
    return internalError();
  }
}

/**
 * POST /api/admin/companies/[id]/exports { includeFiles } (Super Admin) → 202 { success, exportId }.
 * 404 unknown company; 409 when an export of the company is already queued/running. The job runs on the
 * "company-export" queue, or in-process when the queue is unreachable (M10-D5). Audited (company_export.requested).
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const session = await getAdminSession();
    if (!session.success) return session.response;
    const parsedParams = companyIdParamsSchema.safeParse(await params);
    if (!parsedParams.success) return NextResponse.json(buildValidationError(parsedParams.error), { status: 400 });
    let body: unknown = null;
    try {
      body = await request.json();
    } catch {
      body = null;
    }
    const parsed = requestCompanyExportSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });

    const result = await requestCompanyExport({
      companyId: parsedParams.data.id,
      includeFiles: parsed.data.includeFiles,
      adminId: session.admin.sub,
      ipAddress: getClientIp(request),
      now: exportRequestNow(request),
    });
    if (!result.ok) return NextResponse.json({ success: false, message: result.message }, { status: result.status });
    await scheduleCompanyExport({ exportId: result.exportId, companyId: parsedParams.data.id });
    return NextResponse.json({ success: true, exportId: result.exportId }, { status: 202 });
  } catch (error) {
    console.error("[POST /api/admin/companies/[id]/exports]", error);
    return internalError();
  }
}
