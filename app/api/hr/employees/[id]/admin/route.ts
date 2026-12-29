import { NextRequest, NextResponse } from "next/server";

import { updateEmployeeAdmin } from "@/db/repository/hr-employee";
import { authorizeHrConfidential } from "@/lib/hr/http";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { employeeAdminSchema } from "@/validators/hr.schema";

type RouteParams = { params: Promise<{ id: string }> };

/** PUT /api/hr/employees/[id]/admin (hrConfidential:edit): tax class, bank account, ADEM, work permit. Audited (fields only). */
export async function PUT(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeHrConfidential("edit");
    if (!auth.success) return auth.response;
    const { id } = await params;
    const parsed = employeeAdminSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await updateEmployeeAdmin({ companyId: auth.companyObjectId, userId: auth.user.id, ipAddress: getClientIp(request) }, id, parsed.data);
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("PUT /api/hr/employees/[id]/admin", error);
  }
}
