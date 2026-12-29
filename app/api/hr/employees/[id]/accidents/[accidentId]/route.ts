import { NextRequest, NextResponse } from "next/server";

import { deleteAccident, saveAccident } from "@/db/repository/hr-records";
import { authorizeHrConfidential } from "@/lib/hr/http";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { accidentSchema } from "@/validators/hr.schema";

type RouteParams = { params: Promise<{ id: string; accidentId: string }> };

/** PUT /api/hr/employees/[id]/accidents/[accidentId] (hrConfidential:edit): replaces a workplace accident (its work stoppage can be recorded as an absence). Audited. */
export async function PUT(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeHrConfidential("edit");
    if (!auth.success) return auth.response;
    const { id, accidentId } = await params;
    const parsed = accidentSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await saveAccident({ companyId: auth.companyObjectId, userId: auth.user.id, ipAddress: getClientIp(request) }, id, accidentId, parsed.data, auth.company.featureFlags);
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("PUT /api/hr/employees/[id]/accidents/[accidentId]", error);
  }
}

/** DELETE /api/hr/employees/[id]/accidents/[accidentId] (hrConfidential:delete). Audited. */
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeHrConfidential("delete");
    if (!auth.success) return auth.response;
    const { id, accidentId } = await params;
    const result = await deleteAccident({ companyId: auth.companyObjectId, userId: auth.user.id, ipAddress: getClientIp(request) }, id, accidentId);
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("DELETE /api/hr/employees/[id]/accidents/[accidentId]", error);
  }
}
