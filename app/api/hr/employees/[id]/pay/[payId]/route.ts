import { NextRequest, NextResponse } from "next/server";

import { deletePay, updatePay } from "@/db/repository/hr-records";
import { authorizeHrConfidential } from "@/lib/hr/http";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { paySchema } from "@/validators/hr.schema";

type RouteParams = { params: Promise<{ id: string; payId: string }> };

/** PUT /api/hr/employees/[id]/pay/[payId] (hrConfidential:edit): corrects an entry. Audited (no amount). */
export async function PUT(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeHrConfidential("edit");
    if (!auth.success) return auth.response;
    const { id, payId } = await params;
    const parsed = paySchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await updatePay({ companyId: auth.companyObjectId, userId: auth.user.id, ipAddress: getClientIp(request) }, id, payId, parsed.data);
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("PUT /api/hr/employees/[id]/pay/[payId]", error);
  }
}

/** DELETE /api/hr/employees/[id]/pay/[payId] (hrConfidential:delete). Audited. */
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeHrConfidential("delete");
    if (!auth.success) return auth.response;
    const { id, payId } = await params;
    const result = await deletePay({ companyId: auth.companyObjectId, userId: auth.user.id, ipAddress: getClientIp(request) }, id, payId);
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("DELETE /api/hr/employees/[id]/pay/[payId]", error);
  }
}
