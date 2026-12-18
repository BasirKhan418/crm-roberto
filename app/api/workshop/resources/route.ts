import { NextRequest, NextResponse } from "next/server";

import { createWorkshopResource, listWorkshopResources } from "@/db/repository/workshop";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { authorizePlanningConfig } from "@/lib/planning/route-auth";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { workshopResourceSchema } from "@/validators/workshop.schema";

/**
 * Garage sector (automotive requirements §5): workshop resources (bays, lifts, workstations).
 * GET (projects:view or planning:view, ?archived=true for archived ones too): repair-order form, appointments, planner.
 * POST (settings:manage or planning:manage): Settings → Workshop / Settings → Planning. Every sector books its
 * equipment, machines, company vehicles and rooms here (Universal Planning spec 18 Dec 2026).
 */
export async function GET(request: NextRequest) {
  try {
    const projects = await authorizeCompanyRoute({ moduleKey: "projects", action: "view" });
    const auth = projects.success ? projects : await authorizeCompanyRoute({ moduleKey: "planning", action: "view", feature: "businessCenter" });
    if (!auth.success) return projects.success ? auth.response : projects.response;
    const includeArchived = request.nextUrl.searchParams.get("archived") === "true";
    return NextResponse.json({ success: true, items: await listWorkshopResources({ companyId: auth.companyObjectId, includeArchived }) });
  } catch (error) {
    return internalError("GET /api/workshop/resources", error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await authorizePlanningConfig();
    if (!auth.success) return auth.response;
    const parsed = workshopResourceSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await createWorkshopResource({ companyId: auth.companyObjectId, userId: auth.user.id, input: parsed.data });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/workshop/resources", error);
  }
}
