import { NextRequest, NextResponse } from "next/server";

import { getAdminSession } from "@/app/api/admin/_shared";
import { createPlan, listPlans } from "@/db/repository/admin-plans";
import { commercialErrorResponse, readJsonBody } from "@/lib/modules/commercial-http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { createPlanSchema } from "@/validators/admin-commercial.schema";

/** GET /api/admin/plans (Super Admin, M09/B4): every plan with the number of companies on it. */
export async function GET() {
  const session = await getAdminSession();
  if (!session.success) return session.response;
  try {
    return NextResponse.json({ success: true, items: await listPlans() });
  } catch (error) {
    return commercialErrorResponse(error, "GET /api/admin/plans");
  }
}

/** POST /api/admin/plans (Super Admin): strict body, audited. */
export async function POST(request: NextRequest) {
  const session = await getAdminSession();
  if (!session.success) return session.response;
  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  const parsed = createPlanSchema.safeParse(body.body);
  if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
  try {
    const item = await createPlan(parsed.data, { adminId: session.admin.sub, ipAddress: getClientIp(request) });
    return NextResponse.json({ success: true, item }, { status: 201 });
  } catch (error) {
    return commercialErrorResponse(error, "POST /api/admin/plans");
  }
}
