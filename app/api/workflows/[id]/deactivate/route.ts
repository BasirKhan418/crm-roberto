import { NextRequest, NextResponse } from "next/server";

import { deactivateWorkflow } from "@/db/repository/workflow";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError, repositoryFailure } from "@/lib/custom-fields/http";
import { createI18nKey } from "@/lib/i18n/messages";
import { getClientIp } from "@/utils/api/request";
import { workflowIdParamsSchema } from "@/validators/workflow.schema";

type RouteParams = { params: Promise<{ id: string }> };

/** POST /api/workflows/[id]/deactivate: records keep their step; the entity uses standard statuses only. */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "workflows", action: "manage", feature: "workflows" });
    if (!auth.success) return auth.response;

    const idParsed = workflowIdParamsSchema.safeParse(await params);
    if (!idParsed.success) return NextResponse.json({ success: false, message: createI18nKey("workflow.notFound") }, { status: 404 });

    const result = await deactivateWorkflow({
      companyId: auth.companyObjectId,
      id: idParsed.data.id,
      userId: auth.user.id,
      ipAddress: getClientIp(request),
    });
    if (!result.success) return repositoryFailure(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("[POST /api/workflows/[id]/deactivate]", error);
  }
}
