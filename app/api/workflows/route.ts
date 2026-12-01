import { NextRequest, NextResponse } from "next/server";

import { createWorkflow, listWorkflows } from "@/db/repository/workflow";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError, readJson, repositoryFailure } from "@/lib/custom-fields/http";
import { authorizeCompanyRouteAny, type RouteAccessOption } from "@/lib/route-access-fallback";
import { WORKFLOW_ENTITY_MODULE } from "@/lib/workflows/constants";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { createWorkflowSchema, listWorkflowsQuerySchema } from "@/validators/workflow.schema";

/**
 * GET /api/workflows?entity=&activeOnly=
 * workflows:view, or (with an entity) view on that entity's module: record pages need the active workflow.
 */
export async function GET(request: NextRequest) {
  try {
    const parsed = listWorkflowsQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    const options: RouteAccessOption[] = [{ moduleKey: "workflows", action: "view", feature: "workflows" }];
    if (parsed.success && parsed.data.entity) {
      options.push({ moduleKey: WORKFLOW_ENTITY_MODULE[parsed.data.entity], action: "view", feature: "workflows" });
    }
    const auth = await authorizeCompanyRouteAny(options);
    if (!auth.success) return auth.response;
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });

    const items = await listWorkflows({
      companyId: auth.companyObjectId,
      entity: parsed.data.entity,
      activeOnly: parsed.data.activeOnly,
    });
    return NextResponse.json({ success: true, items });
  } catch (error) {
    return internalError("[GET /api/workflows]", error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "workflows", action: "manage", feature: "workflows" });
    if (!auth.success) return auth.response;

    const parsed = createWorkflowSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });

    const result = await createWorkflow({
      companyId: auth.companyObjectId,
      userId: auth.user.id,
      payload: parsed.data,
      ipAddress: getClientIp(request),
    });
    if (!result.success) return repositoryFailure(result);
    return NextResponse.json({ success: true, item: result.data }, { status: 201 });
  } catch (error) {
    return internalError("[POST /api/workflows]", error);
  }
}
