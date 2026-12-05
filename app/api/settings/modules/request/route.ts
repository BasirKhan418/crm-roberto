import { NextRequest, NextResponse } from "next/server";

import { requestModule } from "@/db/repository/company-modules";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { createI18nKey } from "@/lib/i18n/messages";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { moduleRequestSchema } from "@/validators/company-modules.schema";

/**
 * POST /api/settings/modules/request (company, settings:manage): { moduleKey, message? } — asks the platform team
 * for a discoverable module. Writes an AuditLog entry ("module_requested") that Super Admins read through
 * GET /api/admin/module-requests (M09-D13). 404 when the module is not discoverable for the company (unknown, core,
 * retired, restricted), 409 when it is already entitled.
 * M11: this endpoint becomes the Stripe add-on checkout (self-service payment activation); no payment logic in M09.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "settings", action: "manage" });
    if (!auth.success) return auth.response;
    const body = await request.json().catch(() => null);
    const parsed = moduleRequestSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await requestModule({
      companyId: auth.companyObjectId,
      moduleKey: parsed.data.moduleKey,
      message: parsed.data.message ?? null,
      actorId: auth.user.id,
      ipAddress: getClientIp(request),
    });
    if (!result.success) return NextResponse.json({ success: false, message: result.message, field: result.field }, { status: result.status });
    return NextResponse.json({ success: true, message: createI18nKey("settingsModules.errors.requestSent"), item: result.item }, { status: 201 });
  } catch (error) {
    console.error("[POST /api/settings/modules/request]", error);
    return NextResponse.json({ success: false, message: createI18nKey("serverMessages.internalError") }, { status: 500 });
  }
}
