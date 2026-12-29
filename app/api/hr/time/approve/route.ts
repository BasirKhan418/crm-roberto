import { NextRequest, NextResponse } from "next/server";

import { approveShifts } from "@/db/repository/hr-time";
import { authorizeHrTime } from "@/lib/hr/http";
import { internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { approveShiftsSchema } from "@/validators/hr.schema";

/** POST /api/hr/time/approve { ids } (hrTime:manage): approves shifts; their hours go to the project. Audited. */
export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeHrTime("manage");
    if (!auth.success) return auth.response;
    const parsed = approveShiftsSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    return NextResponse.json({ success: true, item: await approveShifts({ companyId: auth.companyObjectId, userId: auth.user.id, role: String(auth.user.role ?? ""), ipAddress: getClientIp(request) }, parsed.data.ids) });
  } catch (error) {
    return internalError("POST /api/hr/time/approve", error);
  }
}
