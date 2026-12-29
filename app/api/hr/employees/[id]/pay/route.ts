import { NextRequest, NextResponse } from "next/server";

import { createPay } from "@/db/repository/hr-records";
import { authorizeHrConfidential } from "@/lib/hr/http";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { paySchema } from "@/validators/hr.schema";

type RouteParams = { params: Promise<{ id: string }> };

/** POST /api/hr/employees/[id]/pay (hrConfidential:create): a salary (a raise is a new one), a bonus or a benefit. Audited (no amount). */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeHrConfidential("create");
    if (!auth.success) return auth.response;
    const { id } = await params;
    const parsed = paySchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await createPay({ companyId: auth.companyObjectId, userId: auth.user.id, ipAddress: getClientIp(request) }, id, parsed.data);
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/hr/employees/[id]/pay", error);
  }
}
