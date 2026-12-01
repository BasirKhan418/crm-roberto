import { NextRequest, NextResponse } from "next/server";

import { softDeleteTimeEntry, updateTimeEntry } from "@/db/repository/time-entry";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { canViewProjectFinancials } from "@/lib/financials/access";
import { stripFinancials } from "@/lib/financials/strip";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { timeEntryAccessOf } from "@/lib/time-entries/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { updateTimeEntrySchema } from "@/validators/time-entry.schema";

type RouteParams = { params: Promise<{ id: string }> };

/** PATCH /api/time-entries/[id] (projects:edit): own entry within 7 days, or projects:manage. */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "projects", action: "edit", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const parsed = updateTimeEntrySchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await updateTimeEntry({ companyId: auth.companyObjectId, access: timeEntryAccessOf(auth), id, input: parsed.data, ipAddress: getClientIp(request) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: stripFinancials("timeEntry", result.data, await canViewProjectFinancials(auth)) });
  } catch (error) {
    return internalError("PATCH /api/time-entries/[id]", error);
  }
}

/** DELETE /api/time-entries/[id] (projects:edit): soft delete, same rights as PATCH (M03-D41). */
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "projects", action: "edit", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const result = await softDeleteTimeEntry({ companyId: auth.companyObjectId, access: timeEntryAccessOf(auth), id, ipAddress: getClientIp(request) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("DELETE /api/time-entries/[id]", error);
  }
}
