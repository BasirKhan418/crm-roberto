import { NextRequest, NextResponse } from "next/server";

import { hrFail, updateSchedule } from "@/db/repository/hr-employee";
import { authorizeHrTime } from "@/lib/hr/http";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { scheduleSchema } from "@/validators/hr.schema";

type RouteParams = { params: Promise<{ id: string }> };

/** PUT /api/hr/employees/[id]/schedule { schedule: [...] | null } (hrTime:edit): own weekly hours, null = the company's. Audited. */
export async function PUT(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeHrTime("edit");
    if (!auth.success) return auth.response;
    const { id } = await params;
    if (auth.staff && !auth.staff.includes(id)) return failureResponse(hrFail(404, "notFound"));
    const parsed = scheduleSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await updateSchedule({ companyId: auth.companyObjectId, userId: auth.user.id, ipAddress: getClientIp(request) }, id, parsed.data.schedule);
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("PUT /api/hr/employees/[id]/schedule", error);
  }
}
