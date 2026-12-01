import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { getRecordWorkflowHistory } from "@/db/repository/workflow";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError } from "@/lib/custom-fields/http";
import { createI18nKey } from "@/lib/i18n/messages";
import { isRoleMatrixModule } from "@/lib/route-access-fallback";
import { WORKFLOW_ENTITIES, WORKFLOW_ENTITY_MODULE } from "@/lib/workflows/constants";
import { buildValidationError } from "@/utils/api/validation";
import { workflowHistoryQuerySchema } from "@/validators/workflow.schema";

const notFound = () => NextResponse.json({ success: false, message: createI18nKey("workflow.recordNotFound") }, { status: 404 });

/**
 * M02/F6: GET /api/workflows/history?entity=&recordId=
 * The record's step history with the names of the users who moved it (step control history popover).
 * Authorized with the ENTITY's module "view" (feature workflows), like reading the record itself.
 * A query without a known entity is authorized with workflows:view and answered 400.
 */
export async function GET(request: NextRequest) {
  try {
    const query = Object.fromEntries(request.nextUrl.searchParams);
    const entity = z.enum(WORKFLOW_ENTITIES).safeParse(query.entity);
    const moduleKey = entity.success ? WORKFLOW_ENTITY_MODULE[entity.data] : null;

    const auth =
      moduleKey && isRoleMatrixModule(moduleKey)
        ? await authorizeCompanyRoute({ moduleKey, action: "view", feature: "workflows" })
        : await authorizeCompanyRoute({ moduleKey: "workflows", action: "view", feature: "workflows" });
    if (!auth.success) return auth.response;

    const parsed = workflowHistoryQuerySchema.safeParse(query);
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    // project / task records arrive with M03.
    if (!moduleKey || !isRoleMatrixModule(moduleKey)) return notFound();

    const result = await getRecordWorkflowHistory({
      companyId: auth.companyObjectId,
      scope: auth.tenant,
      entity: parsed.data.entity,
      recordId: parsed.data.recordId,
    });
    if (!result) return notFound();
    return NextResponse.json({ success: true, workflowStep: result.workflowStep, items: result.items });
  } catch (error) {
    return internalError("[GET /api/workflows/history]", error);
  }
}
