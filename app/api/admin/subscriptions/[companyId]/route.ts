import { NextRequest, NextResponse } from "next/server";

import { getAdminSession } from "@/app/api/admin/_shared";
import { getSubscriptionDetail, updateSubscription } from "@/db/repository/subscriptions";
import { commercialErrorResponse, readJsonBody } from "@/lib/modules/commercial-http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { companyIdParamsSchema, subscriptionChangeSchema } from "@/validators/admin-commercial.schema";

type RouteParams = { params: Promise<{ companyId: string }> };

/** GET /api/admin/subscriptions/[companyId] (Super Admin, M09/B4): licence + resolved entitlements + allowed moves. */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  const session = await getAdminSession();
  if (!session.success) return session.response;
  const parsed = companyIdParamsSchema.safeParse(await params);
  if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
  try {
    return NextResponse.json({ success: true, item: await getSubscriptionDetail(parsed.data.companyId) });
  } catch (error) {
    return commercialErrorResponse(error, "GET /api/admin/subscriptions/[companyId]");
  }
}

/**
 * PATCH /api/admin/subscriptions/[companyId] (Super Admin): plan, billing cycle, status (state machine; invalid → 409),
 * dates, grace days, extra users / storage, add-ons, overrides (reason required), cancel. "suspended" / "active" are
 * synced to Company.status; history + audit + entitlement invalidation on every change.
 */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  const session = await getAdminSession();
  if (!session.success) return session.response;
  const parsedParams = companyIdParamsSchema.safeParse(await params);
  if (!parsedParams.success) return NextResponse.json(buildValidationError(parsedParams.error), { status: 400 });
  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  const parsed = subscriptionChangeSchema.safeParse(body.body);
  if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
  try {
    const item = await updateSubscription(parsedParams.data.companyId, parsed.data, { adminId: session.admin.sub, ipAddress: getClientIp(request) });
    return NextResponse.json({ success: true, item });
  } catch (error) {
    return commercialErrorResponse(error, "PATCH /api/admin/subscriptions/[companyId]");
  }
}
