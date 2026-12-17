import { NextRequest, NextResponse } from "next/server";

import { createRequirementsFromWorkItems } from "@/db/repository/material-requirement";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { projectGate } from "@/lib/materials/api";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { fromWorkItemsSchema } from "@/validators/material.schema";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * POST /api/projects/[id]/material-requirements/from-work-items {workItemIds[], ratios[{materialId, qtyPerUnit}],
 * neededBy?} (materials:create + project access): requirements = contractQuantity × qtyPerUnit (roundQty) per work
 * item and ratio. The quoted work items are only read, never changed.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "materials", action: "create", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const gate = await projectGate(auth, id, { write: true });
    if (!gate.ok) return gate.response;
    const parsed = fromWorkItemsSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await createRequirementsFromWorkItems({ companyId: auth.companyObjectId, projectId: gate.project._id, actorId: auth.user.id, input: parsed.data, ipAddress: getClientIp(request) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, items: result.data.items, skipped: result.data.skipped }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/projects/[id]/material-requirements/from-work-items", error);
  }
}
