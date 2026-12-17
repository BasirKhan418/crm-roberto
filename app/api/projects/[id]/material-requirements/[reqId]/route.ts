import { NextRequest, NextResponse } from "next/server";

import { deleteRequirement, updateRequirement } from "@/db/repository/material-requirement";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { projectGate } from "@/lib/materials/api";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { updateRequirementSchema } from "@/validators/material.schema";

type RouteParams = { params: Promise<{ id: string; reqId: string }> };

/** PATCH …/material-requirements/[reqId] {requiredQty?, workItemId?, neededBy?, notes?} (materials:edit + project access). */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "materials", action: "edit", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id, reqId } = await params;
    const gate = await projectGate(auth, id, { write: true });
    if (!gate.ok) return gate.response;
    const parsed = updateRequirementSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await updateRequirement({ companyId: auth.companyObjectId, projectId: gate.project._id, actorId: auth.user.id, id: reqId, input: parsed.data, ipAddress: getClientIp(request) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("PATCH /api/projects/[id]/material-requirements/[reqId]", error);
  }
}

/** DELETE …/material-requirements/[reqId] (materials:delete): releases its reservation, then soft-deletes it. */
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "materials", action: "delete", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id, reqId } = await params;
    const gate = await projectGate(auth, id, { write: true });
    if (!gate.ok) return gate.response;
    const result = await deleteRequirement({ companyId: auth.companyObjectId, projectId: gate.project._id, actorId: auth.user.id, id: reqId, ipAddress: getClientIp(request) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("DELETE /api/projects/[id]/material-requirements/[reqId]", error);
  }
}
