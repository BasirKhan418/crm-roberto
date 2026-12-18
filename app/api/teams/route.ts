import { NextRequest, NextResponse } from "next/server";

import { createTeam, listTeams } from "@/db/repository/team";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { authorizePlanningConfig } from "@/lib/planning/route-auth";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { teamSchema } from "@/validators/planning-resources.schema";

/**
 * Universal Planning spec (18 Dec 2026): teams.
 * GET (planning:view or calendar:view, ?archived=true for archived ones too): planner groupings, booking and
 * internal-event pickers. POST (planning:manage or settings:manage): Settings → Planning.
 */
export async function GET(request: NextRequest) {
  try {
    const planning = await authorizeCompanyRoute({ moduleKey: "planning", action: "view", feature: "businessCenter" });
    const auth = planning.success ? planning : await authorizeCompanyRoute({ moduleKey: "calendar", action: "view", feature: "businessCenter" });
    if (!auth.success) return planning.success ? auth.response : planning.response;
    const includeArchived = request.nextUrl.searchParams.get("archived") === "true";
    return NextResponse.json({ success: true, items: await listTeams({ companyId: auth.companyObjectId, includeArchived }) });
  } catch (error) {
    return internalError("GET /api/teams", error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await authorizePlanningConfig();
    if (!auth.success) return auth.response;
    const parsed = teamSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await createTeam({ companyId: auth.companyObjectId, userId: auth.user.id, input: parsed.data, ipAddress: getClientIp(request) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/teams", error);
  }
}
