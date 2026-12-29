import { NextRequest, NextResponse } from "next/server";

import { deleteVisit, updateVisit } from "@/db/repository/hr-records";
import { authorizeHrConfidential } from "@/lib/hr/http";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { visitSchema } from "@/validators/hr.schema";

type RouteParams = { params: Promise<{ id: string; visitId: string }> };

/** PUT /api/hr/employees/[id]/visits/[visitId] (hrConfidential:edit): replaces an occupational health appointment. Audited. */
export async function PUT(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeHrConfidential("edit");
    if (!auth.success) return auth.response;
    const { id, visitId } = await params;
    const parsed = visitSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await updateVisit({ companyId: auth.companyObjectId, userId: auth.user.id, ipAddress: getClientIp(request) }, id, visitId, parsed.data);
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("PUT /api/hr/employees/[id]/visits/[visitId]", error);
  }
}

/** DELETE /api/hr/employees/[id]/visits/[visitId] (hrConfidential:delete). Audited. */
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeHrConfidential("delete");
    if (!auth.success) return auth.response;
    const { id, visitId } = await params;
    const result = await deleteVisit({ companyId: auth.companyObjectId, userId: auth.user.id, ipAddress: getClientIp(request) }, id, visitId);
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("DELETE /api/hr/employees/[id]/visits/[visitId]", error);
  }
}
