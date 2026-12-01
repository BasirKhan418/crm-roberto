import { NextRequest, NextResponse } from "next/server";

import { getWorkflow, updateWorkflow } from "@/db/repository/workflow";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError, readJson, repositoryFailure } from "@/lib/custom-fields/http";
import { createI18nKey } from "@/lib/i18n/messages";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { updateWorkflowSchema, workflowIdParamsSchema } from "@/validators/workflow.schema";

type RouteParams = { params: Promise<{ id: string }> };

const notFound = () => NextResponse.json({ success: false, message: createI18nKey("workflow.notFound") }, { status: 404 });

export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "workflows", action: "view", feature: "workflows" });
    if (!auth.success) return auth.response;

    const idParsed = workflowIdParamsSchema.safeParse(await params);
    if (!idParsed.success) return notFound();

    const item = await getWorkflow({ companyId: auth.companyObjectId, id: idParsed.data.id });
    if (!item) return notFound();
    return NextResponse.json({ success: true, item });
  } catch (error) {
    return internalError("[GET /api/workflows/[id]]", error);
  }
}

export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "workflows", action: "manage", feature: "workflows" });
    if (!auth.success) return auth.response;

    const idParsed = workflowIdParamsSchema.safeParse(await params);
    if (!idParsed.success) return notFound();

    const parsed = updateWorkflowSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });

    const result = await updateWorkflow({
      companyId: auth.companyObjectId,
      id: idParsed.data.id,
      userId: auth.user.id,
      payload: parsed.data,
      ipAddress: getClientIp(request),
    });
    if (!result.success) return repositoryFailure(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("[PATCH /api/workflows/[id]]", error);
  }
}
