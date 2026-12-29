import { NextRequest, NextResponse } from "next/server";

import { recordEmployeeAbsence } from "@/db/repository/hr-employee";
import { authorizeHr } from "@/lib/hr/http";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { employeeAbsenceSchema } from "@/validators/hr.schema";

type RouteParams = { params: Promise<{ id: string }> };

/** POST /api/hr/employees/[id]/absences (hr:edit): an approved absence; with a linked account it is a normal absence of the planning. Audited. */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeHr("edit");
    if (!auth.success) return auth.response;
    const { id } = await params;
    const parsed = employeeAbsenceSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await recordEmployeeAbsence({ companyId: auth.companyObjectId, userId: auth.user.id, ipAddress: getClientIp(request) }, id, parsed.data, auth.company.featureFlags);
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/hr/employees/[id]/absences", error);
  }
}
