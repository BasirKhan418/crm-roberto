import { NextRequest, NextResponse } from "next/server";

import { getAdminSession } from "@/app/api/admin/_shared";
import { provisionCompany } from "@/db/repository/company-provisioning";
import { createI18nKey } from "@/lib/i18n/messages";
import { readJsonBody } from "@/lib/modules/commercial-http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { provisionCompanySchema } from "@/validators/registration.schema";

/**
 * POST /api/admin/companies/provision (Super Admin): creates a company workspace, invites its owner (email with the
 * link to set a password; the link is also returned) and starts it on the free trial or on a plan, with an optional
 * industry template.
 */
export async function POST(request: NextRequest) {
  const session = await getAdminSession();
  if (!session.success) return session.response;
  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  const parsed = provisionCompanySchema.safeParse(body.body);
  if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
  try {
    const result = await provisionCompany(parsed.data, { adminId: session.admin.sub, ipAddress: getClientIp(request), appUrl: process.env.NEXT_PUBLIC_APP_URL || request.nextUrl.origin });
    if (!result.success) {
      return NextResponse.json(
        { success: false, message: result.message, ...(result.field ? { fieldErrors: { [result.field]: [result.message] } } : {}) },
        { status: result.status }
      );
    }
    return NextResponse.json({ success: true, item: result.data }, { status: 201 });
  } catch (error) {
    console.error("[POST /api/admin/companies/provision]", error);
    return NextResponse.json({ success: false, message: createI18nKey("serverMessages.internalError") }, { status: 500 });
  }
}
