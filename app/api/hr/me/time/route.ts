import { NextRequest, NextResponse } from "next/server";

import { clock, getOwnTime } from "@/db/repository/hr-time";
import { authorizeOwnFile } from "@/lib/hr/http";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { clockSchema, timeRangeSchema } from "@/validators/hr.schema";

/** GET /api/hr/me/time?from&to (self): own shifts, hours expected and overtime. */
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeOwnFile();
    if (!auth.success) return auth.response;
    const range = timeRangeSchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!range.success) return NextResponse.json(buildValidationError(range.error), { status: 400 });
    return NextResponse.json({ success: true, item: await getOwnTime(auth.companyObjectId, auth.employee._id, range.data) });
  } catch (error) {
    return internalError("GET /api/hr/me/time", error);
  }
}

/** POST /api/hr/me/time { action: in | break_start | break_end | out, projectId?, note? } (self): the server sets the time. */
export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeOwnFile();
    if (!auth.success) return auth.response;
    const parsed = clockSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await clock({ companyId: auth.companyObjectId, userId: auth.user.id, role: String(auth.user.role ?? ""), ipAddress: getClientIp(request) }, auth.employee, parsed.data);
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("POST /api/hr/me/time", error);
  }
}
