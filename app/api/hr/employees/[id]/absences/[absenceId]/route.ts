import { NextRequest, NextResponse } from "next/server";

import { cancelEmployeeAbsence } from "@/db/repository/hr-employee";
import { authorizeHr } from "@/lib/hr/http";
import { failureResponse, internalError } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";

type RouteParams = { params: Promise<{ id: string; absenceId: string }> };

/** DELETE /api/hr/employees/[id]/absences/[absenceId] (hr:edit): cancels an absence recorded in a file without an account. Audited. */
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeHr("edit");
    if (!auth.success) return auth.response;
    const { id, absenceId } = await params;
    const result = await cancelEmployeeAbsence({ companyId: auth.companyObjectId, userId: auth.user.id, ipAddress: getClientIp(request) }, id, absenceId);
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("DELETE /api/hr/employees/[id]/absences/[absenceId]", error);
  }
}
