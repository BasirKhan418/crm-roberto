import { NextRequest, NextResponse } from "next/server";

import { getAdminSession } from "@/app/api/admin/_shared";
import { previewSubscriptionChange } from "@/db/repository/subscriptions";
import { commercialErrorResponse, readJsonBody } from "@/lib/modules/commercial-http";
import { buildValidationError } from "@/utils/api/validation";
import { companyIdParamsSchema, subscriptionChangeSchema } from "@/validators/admin-commercial.schema";

type RouteParams = { params: Promise<{ companyId: string }> };

/**
 * POST /api/admin/subscriptions/[companyId]/preview (Super Admin, M09/B4): the PATCH body resolved on a copy of the
 * licence → entitlements before / after, modules gained / lost, limit changes. NEVER saves (no write, no audit).
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  const session = await getAdminSession();
  if (!session.success) return session.response;
  const parsedParams = companyIdParamsSchema.safeParse(await params);
  if (!parsedParams.success) return NextResponse.json(buildValidationError(parsedParams.error), { status: 400 });
  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  const parsed = subscriptionChangeSchema.safeParse(body.body);
  if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
  try {
    const item = await previewSubscriptionChange(parsedParams.data.companyId, parsed.data, { adminId: session.admin.sub });
    return NextResponse.json({ success: true, item });
  } catch (error) {
    return commercialErrorResponse(error, "POST /api/admin/subscriptions/[companyId]/preview");
  }
}
