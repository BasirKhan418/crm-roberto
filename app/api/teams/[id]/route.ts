import { NextRequest, NextResponse } from "next/server";

import { updateTeam } from "@/db/repository/team";
import { authorizePlanningConfig } from "@/lib/planning/route-auth";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { updateTeamSchema } from "@/validators/planning-resources.schema";

type RouteParams = { params: Promise<{ id: string }> };

/** PATCH /api/teams/[id] (planning:manage or settings:manage): name, colour, leader, members, department, archive. */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizePlanningConfig();
    if (!auth.success) return auth.response;
    const { id } = await params;
    const parsed = updateTeamSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await updateTeam({ companyId: auth.companyObjectId, userId: auth.user.id, id, input: parsed.data, ipAddress: getClientIp(request) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("PATCH /api/teams/[id]", error);
  }
}

/** DELETE /api/teams/[id]: archives the team (past bookings keep it). */
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizePlanningConfig();
    if (!auth.success) return auth.response;
    const { id } = await params;
    const result = await updateTeam({ companyId: auth.companyObjectId, userId: auth.user.id, id, input: { archived: true }, ipAddress: getClientIp(request) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("DELETE /api/teams/[id]", error);
  }
}
