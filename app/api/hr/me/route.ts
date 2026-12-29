import { NextRequest, NextResponse } from "next/server";

import { getOwnFile, updateOwnFile } from "@/db/repository/hr-employee";
import { authorizeOwnFile } from "@/lib/hr/http";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { updateOwnFileSchema } from "@/validators/hr.schema";

/** GET /api/hr/me (self): the caller's own employee file, without the HR notes. */
export async function GET() {
  try {
    const auth = await authorizeOwnFile();
    if (!auth.success) return auth.response;
    const result = await getOwnFile(auth.companyObjectId, auth.employee._id, auth.company.featureFlags.expenses);
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("GET /api/hr/me", error);
  }
}

/** PATCH /api/hr/me (self): own contact details and emergency contacts only; HR is told. Audited. */
export async function PATCH(request: NextRequest) {
  try {
    const auth = await authorizeOwnFile();
    if (!auth.success) return auth.response;
    const parsed = updateOwnFileSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await updateOwnFile({ companyId: auth.companyObjectId, userId: auth.user.id, ipAddress: getClientIp(request) }, auth.employee, parsed.data);
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("PATCH /api/hr/me", error);
  }
}
