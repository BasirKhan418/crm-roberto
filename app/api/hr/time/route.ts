import { NextRequest, NextResponse } from "next/server";

import { getStaffTime, saveShift } from "@/db/repository/hr-time";
import { authorizeHrTime } from "@/lib/hr/http";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { shiftSchema, timeRangeSchema } from "@/validators/hr.schema";

/** GET /api/hr/time?from&to (hrTime:view, 62 days at most): hours of the staff the caller follows (their team, or everyone with hrTimeAll:view), shifts, hours per project and customer. */
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeHrTime("view");
    if (!auth.success) return auth.response;
    const range = timeRangeSchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!range.success) return NextResponse.json(buildValidationError(range.error), { status: 400 });
    return NextResponse.json({ success: true, item: await getStaffTime(auth.companyObjectId, range.data, auth.staff) });
  } catch (error) {
    return internalError("GET /api/hr/time", error);
  }
}

/** POST /api/hr/time (hrTime:create): a shift typed by hand. Audited. */
export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeHrTime("create");
    if (!auth.success) return auth.response;
    const parsed = shiftSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await saveShift({ companyId: auth.companyObjectId, userId: auth.user.id, ipAddress: getClientIp(request) }, null, parsed.data, auth.staff);
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/hr/time", error);
  }
}
