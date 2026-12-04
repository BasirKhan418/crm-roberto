import { NextRequest, NextResponse } from "next/server";

import { getAdminSession } from "@/app/api/admin/_shared";
import { getModule, updateModule } from "@/db/repository/admin-modules";
import { createI18nKey } from "@/lib/i18n/messages";
import { commercialErrorResponse, readJsonBody } from "@/lib/modules/commercial-http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { moduleKeyParamsSchema, updateModuleSchema } from "@/validators/admin-commercial.schema";

type RouteParams = { params: Promise<{ key: string }> };

/** GET /api/admin/modules/[key] (Super Admin, M09/B4). */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  const session = await getAdminSession();
  if (!session.success) return session.response;
  const parsed = moduleKeyParamsSchema.safeParse(await params);
  if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
  try {
    const item = await getModule(parsed.data.key);
    if (!item) return NextResponse.json({ success: false, message: createI18nKey("adminCommercial.errors.moduleNotFound") }, { status: 404 });
    return NextResponse.json({ success: true, item });
  } catch (error) {
    return commercialErrorResponse(error, "GET /api/admin/modules/[key]");
  }
}

/**
 * PATCH /api/admin/modules/[key] (Super Admin): key immutable (not in the strict body), core modules cannot be
 * deactivated nor re-categorised (409), dependsOn must exist (400) and create no cycle (409), price changes recorded
 * in priceHistory. Audited; every company's entitlements are invalidated.
 */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  const session = await getAdminSession();
  if (!session.success) return session.response;
  const parsedParams = moduleKeyParamsSchema.safeParse(await params);
  if (!parsedParams.success) return NextResponse.json(buildValidationError(parsedParams.error), { status: 400 });
  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  const parsed = updateModuleSchema.safeParse(body.body);
  if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
  try {
    const item = await updateModule(parsedParams.data.key, parsed.data, { adminId: session.admin.sub, ipAddress: getClientIp(request) });
    return NextResponse.json({ success: true, item });
  } catch (error) {
    return commercialErrorResponse(error, "PATCH /api/admin/modules/[key]");
  }
}
