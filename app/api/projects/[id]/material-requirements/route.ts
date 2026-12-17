import { NextRequest, NextResponse } from "next/server";

import { createRequirement, listRequirements } from "@/db/repository/material-requirement";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { projectGate } from "@/lib/materials/api";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { createRequirementSchema, requirementListQuerySchema } from "@/validators/material.schema";

type RouteParams = { params: Promise<{ id: string }> };

/** GET /api/projects/[id]/material-requirements?status|page|limit (materials:view + project access): no money. */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "materials", action: "view", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const gate = await projectGate(auth, id);
    if (!gate.ok) return gate.response;
    const parsed = requirementListQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await listRequirements({ companyId: auth.companyObjectId, projectId: gate.project._id, query: parsed.data });
    return NextResponse.json({ success: true, items: result.items, pagination: result.pagination });
  } catch (error) {
    return internalError("GET /api/projects/[id]/material-requirements", error);
  }
}

/**
 * POST /api/projects/[id]/material-requirements {materialId, requiredQty, workItemId?, neededBy?, notes?}
 * (materials:create + project access): the material must be the company's and the work item the project's (400).
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "materials", action: "create", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const gate = await projectGate(auth, id, { write: true });
    if (!gate.ok) return gate.response;
    const parsed = createRequirementSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await createRequirement({ companyId: auth.companyObjectId, projectId: gate.project._id, actorId: auth.user.id, input: parsed.data, ipAddress: getClientIp(request) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/projects/[id]/material-requirements", error);
  }
}
