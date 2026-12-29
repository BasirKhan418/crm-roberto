import { NextRequest, NextResponse } from "next/server";

import { createEmployee, listEmployees } from "@/db/repository/hr-employee";
import { authorizeHr } from "@/lib/hr/http";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { createEmployeeSchema } from "@/validators/hr.schema";

/** GET /api/hr/employees (hr:view, ?left=true for people who left too): the employee files. */
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeHr("view");
    if (!auth.success) return auth.response;
    const items = await listEmployees({ companyId: auth.companyObjectId, includeLeft: request.nextUrl.searchParams.get("left") === "true" });
    return NextResponse.json({ success: true, items });
  } catch (error) {
    return internalError("GET /api/hr/employees", error);
  }
}

/** POST /api/hr/employees (hr:create): a new file, with or without a user account. Audited. */
export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeHr("create");
    if (!auth.success) return auth.response;
    const parsed = createEmployeeSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await createEmployee({ companyId: auth.companyObjectId, userId: auth.user.id, ipAddress: getClientIp(request) }, parsed.data, { confidential: auth.confidential.edit });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/hr/employees", error);
  }
}
