import { NextRequest, NextResponse } from "next/server";

import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { createLoadingSlip, listLoadingSlips } from "@/lib/loading-slips/service";
import { forbidden, mayConsume, projectGate } from "@/lib/materials/api";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { createLoadingSlipSchema } from "@/validators/loading-slip.schema";

type RouteParams = { params: Promise<{ id: string }> };

/** GET /api/projects/[id]/loading-slips (materials:view, project access): the slips + what is on site now. No prices. */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "materials", action: "view", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const gate = await projectGate(auth, id);
    if (!gate.ok) return gate.response;
    return NextResponse.json({ success: true, ...(await listLoadingSlips(auth.companyObjectId, gate.project._id)) });
  } catch (error) {
    return internalError("GET /api/projects/[id]/loading-slips", error);
  }
}

/**
 * POST /api/projects/[id]/loading-slips { direction: out|return, lines[{materialId, quantity, unitInput}], note? }
 * (materials:edit, or field staff on their own project — same rule as a site consumption): stock out of the depot for
 * the project, or back in. All lines or none.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "materials", action: "view", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const gate = await projectGate(auth, id, { write: true });
    if (!gate.ok) return gate.response;
    if (!mayConsume(auth, gate)) return forbidden();
    const parsed = createLoadingSlipSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await createLoadingSlip({ companyId: auth.companyObjectId, projectId: gate.project._id, actorId: auth.user.id, input: parsed.data, ipAddress: getClientIp(request) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.item }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/projects/[id]/loading-slips", error);
  }
}
