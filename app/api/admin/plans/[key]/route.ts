import { NextRequest, NextResponse } from "next/server";

import { getAdminSession } from "@/app/api/admin/_shared";
import { deactivatePlan, getPlan, updatePlan } from "@/db/repository/admin-plans";
import { createI18nKey } from "@/lib/i18n/messages";
import { commercialErrorResponse, readJsonBody } from "@/lib/modules/commercial-http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { planKeyParamsSchema, updatePlanSchema } from "@/validators/admin-commercial.schema";

type RouteParams = { params: Promise<{ key: string }> };

/** GET /api/admin/plans/[key] (Super Admin, M09/B4). */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  const session = await getAdminSession();
  if (!session.success) return session.response;
  const parsed = planKeyParamsSchema.safeParse(await params);
  if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
  try {
    const item = await getPlan(parsed.data.key);
    if (!item) return NextResponse.json({ success: false, message: createI18nKey("adminCommercial.errors.planNotFound") }, { status: 404 });
    return NextResponse.json({ success: true, item });
  } catch (error) {
    return commercialErrorResponse(error, "GET /api/admin/plans/[key]");
  }
}

/** PATCH /api/admin/plans/[key] (Super Admin): key immutable; deactivating a plan in use → 409 with the count. */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  const session = await getAdminSession();
  if (!session.success) return session.response;
  const parsedParams = planKeyParamsSchema.safeParse(await params);
  if (!parsedParams.success) return NextResponse.json(buildValidationError(parsedParams.error), { status: 400 });
  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  const parsed = updatePlanSchema.safeParse(body.body);
  if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
  try {
    const item = await updatePlan(parsedParams.data.key, parsed.data, { adminId: session.admin.sub, ipAddress: getClientIp(request) });
    return NextResponse.json({ success: true, item });
  } catch (error) {
    return commercialErrorResponse(error, "PATCH /api/admin/plans/[key]");
  }
}

/** DELETE /api/admin/plans/[key] (Super Admin): isActive false when no company uses it; else 409 { count }. */
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  const session = await getAdminSession();
  if (!session.success) return session.response;
  const parsed = planKeyParamsSchema.safeParse(await params);
  if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
  try {
    const item = await deactivatePlan(parsed.data.key, { adminId: session.admin.sub, ipAddress: getClientIp(request) });
    return NextResponse.json({ success: true, item });
  } catch (error) {
    return commercialErrorResponse(error, "DELETE /api/admin/plans/[key]");
  }
}
