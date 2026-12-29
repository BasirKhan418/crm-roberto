import { NextRequest, NextResponse } from "next/server";

import { reopenShift } from "@/db/repository/hr-time";
import { authorizeHrTime } from "@/lib/hr/http";
import { failureResponse, internalError } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";

type RouteParams = { params: Promise<{ shiftId: string }> };

/** POST /api/hr/time/[shiftId]/reopen (hrTime:manage): takes an approval back, and its hours off the project. Audited. */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeHrTime("manage");
    if (!auth.success) return auth.response;
    const { shiftId } = await params;
    const result = await reopenShift({ companyId: auth.companyObjectId, userId: auth.user.id, role: String(auth.user.role ?? ""), ipAddress: getClientIp(request) }, shiftId);
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("POST /api/hr/time/[shiftId]/reopen", error);
  }
}
