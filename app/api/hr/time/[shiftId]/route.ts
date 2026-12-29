import { NextRequest, NextResponse } from "next/server";

import { deleteShift, saveShift } from "@/db/repository/hr-time";
import { authorizeHrTime } from "@/lib/hr/http";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { shiftSchema } from "@/validators/hr.schema";

type RouteParams = { params: Promise<{ shiftId: string }> };

/** PUT /api/hr/time/[shiftId] (hrTime:edit): corrects a shift that is not approved. Audited. */
export async function PUT(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeHrTime("edit");
    if (!auth.success) return auth.response;
    const { shiftId } = await params;
    const parsed = shiftSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await saveShift({ companyId: auth.companyObjectId, userId: auth.user.id, ipAddress: getClientIp(request) }, shiftId, parsed.data, auth.staff);
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("PUT /api/hr/time/[shiftId]", error);
  }
}

/** DELETE /api/hr/time/[shiftId] (hrTime:delete): removes a shift that is not approved. Audited. */
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeHrTime("delete");
    if (!auth.success) return auth.response;
    const { shiftId } = await params;
    const result = await deleteShift({ companyId: auth.companyObjectId, userId: auth.user.id, ipAddress: getClientIp(request) }, shiftId, auth.staff);
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("DELETE /api/hr/time/[shiftId]", error);
  }
}
