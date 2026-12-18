import { NextRequest, NextResponse } from "next/server";

import { deleteAssignment, updateAssignment } from "@/db/repository/assignment";
import { userLocale } from "@/lib/calendar/http";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { getClientIp } from "@/utils/api/request";
import { updateAssignmentSchema } from "@/validators/planning.schema";
import { projectWriteRefusal } from "@/lib/projects/write-guard";

type RouteParams = { params: Promise<{ id: string; assignmentId: string }> };

/** PATCH /api/projects/[id]/assignments/[assignmentId] (planning:edit, feature businessCenter): dates, times, role, instructions. */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "planning", action: "edit", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const parsed = updateAssignmentSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const { id, assignmentId } = await params;
    {
      const readOnly = await projectWriteRefusal(auth.companyObjectId, id); // client report 18 Dec 2026 I4
      if (readOnly) return readOnly;
    }
    const result = await updateAssignment({ companyId: auth.companyObjectId, projectId: id, assignmentId, actorId: auth.user.id, input: parsed.data, ipAddress: getClientIp(request), locale: userLocale(auth) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data.assignment, warnings: result.data.warnings });
  } catch (error) {
    return internalError("PATCH /api/projects/[id]/assignments/[assignmentId]", error);
  }
}

/** DELETE /api/projects/[id]/assignments/[assignmentId] (planning:delete, feature businessCenter): soft delete; pending reminders are cancelled. */
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "planning", action: "delete", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const { id, assignmentId } = await params;
    const result = await deleteAssignment({ companyId: auth.companyObjectId, projectId: id, assignmentId, actorId: auth.user.id, ipAddress: getClientIp(request) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("DELETE /api/projects/[id]/assignments/[assignmentId]", error);
  }
}
