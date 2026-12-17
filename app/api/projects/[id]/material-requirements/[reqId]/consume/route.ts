import { NextRequest, NextResponse } from "next/server";

import { consumeRequirement } from "@/db/repository/material-requirement";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { costVisible, forbidden, mayConsume, projectGate } from "@/lib/materials/api";
import { stripMoney } from "@/lib/projects/financial-mask";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { consumeSchema } from "@/validators/material.schema";

type RouteParams = { params: Promise<{ id: string; reqId: string }> };

/**
 * POST …/material-requirements/[reqId]/consume {quantity, note?, mediaId?} (materials:edit, or field staff on their
 * own project; lib/materials/api.ts mayConsume): records the site consumption (reservation first, then free stock).
 * A project the caller is not on → 404; secretary / read-only → 403.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "materials", action: "view", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id, reqId } = await params;
    const gate = await projectGate(auth, id, { write: true });
    if (!gate.ok) return gate.response;
    if (!mayConsume(auth, gate)) return forbidden();
    const parsed = consumeSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await consumeRequirement({ companyId: auth.companyObjectId, projectId: gate.project._id, actorId: auth.user.id, id: reqId, input: parsed.data, ipAddress: getClientIp(request) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: stripMoney(result.data, [], await costVisible(auth)) }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/projects/[id]/material-requirements/[reqId]/consume", error);
  }
}
