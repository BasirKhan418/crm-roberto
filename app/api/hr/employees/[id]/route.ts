import { NextRequest, NextResponse } from "next/server";

import { getEmployeeFile, updateEmployee } from "@/db/repository/hr-employee";
import { authorizeHr } from "@/lib/hr/http";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { updateEmployeeSchema } from "@/validators/hr.schema";

type RouteParams = { params: Promise<{ id: string }> };

/** GET /api/hr/employees/[id] (hr:view): the whole file. Health, accidents, the ID number and confidential files need hrConfidential:view. */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeHr("view");
    if (!auth.success) return auth.response;
    const { id } = await params;
    const result = await getEmployeeFile({ companyId: auth.companyObjectId, id, confidential: auth.confidential.view, expenses: auth.company.featureFlags.expenses });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("GET /api/hr/employees/[id]", error);
  }
}

/** PATCH /api/hr/employees/[id] (hr:edit): details, linked account (the last day: …/departure). Audited. */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeHr("edit");
    if (!auth.success) return auth.response;
    const { id } = await params;
    const parsed = updateEmployeeSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await updateEmployee({ companyId: auth.companyObjectId, userId: auth.user.id, ipAddress: getClientIp(request) }, id, parsed.data, { confidential: auth.confidential.edit });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("PATCH /api/hr/employees/[id]", error);
  }
}
