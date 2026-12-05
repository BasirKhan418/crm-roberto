import { NextRequest, NextResponse } from "next/server";

import { getAdminSession } from "@/app/api/admin/_shared";
import { getCompanyQuotaOverview, updateCompanyQuotas } from "@/lib/usage/admin";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { companyIdParamsSchema } from "@/validators/super-admin.schema";
import { updateCompanyQuotasSchema } from "@/validators/usage.schema";
import { createI18nKey } from "@/lib/i18n/messages";

type RouteParams = { params: Promise<{ id: string }> };

/** GET /api/admin/companies/[id]/quotas (Super Admin): quotas, limits, current-month usage, paid chat options. */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const session = await getAdminSession();
    if (!session.success) return session.response;
    const parsed = companyIdParamsSchema.safeParse(await params);
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const item = await getCompanyQuotaOverview(parsed.data.id);
    if (!item) return NextResponse.json({ success: false, message: createI18nKey("serverMessages.companyNotFound") }, { status: 404 });
    return NextResponse.json({ success: true, item });
  } catch (error) {
    console.error("[GET /api/admin/companies/[id]/quotas]", error);
    return NextResponse.json({ success: false, message: createI18nKey("serverMessages.internalError") }, { status: 500 });
  }
}

/** PATCH /api/admin/companies/[id]/quotas (Super Admin): { quotas?, featureFlags?: {voiceMessages, videoMessages, aiTranscription} }, audited. */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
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
    const parsed = updateCompanyQuotasSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const item = await updateCompanyQuotas({ companyId: parsedParams.data.id, input: parsed.data, performedBy: session.admin.sub, ipAddress: getClientIp(request) });
    if (!item) return NextResponse.json({ success: false, message: createI18nKey("serverMessages.companyNotFound") }, { status: 404 });
    return NextResponse.json({ success: true, item });
  } catch (error) {
    console.error("[PATCH /api/admin/companies/[id]/quotas]", error);
    return NextResponse.json({ success: false, message: createI18nKey("serverMessages.internalError") }, { status: 500 });
  }
}
