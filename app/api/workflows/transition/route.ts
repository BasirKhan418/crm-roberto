import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { transitionRecord } from "@/db/repository/workflow";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError, readJson, repositoryFailure } from "@/lib/custom-fields/http";
import { createI18nKey } from "@/lib/i18n/messages";
import { isRoleMatrixModule } from "@/lib/route-access-fallback";
import { WORKFLOW_ENTITIES, WORKFLOW_ENTITY_MODULE } from "@/lib/workflows/constants";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { transitionRecordSchema } from "@/validators/workflow.schema";

/**
 * POST /api/workflows/transition { entity, recordId, to, comment? }
 * Authorized with the ENTITY's module "edit" (feature workflows), then the workflow's role rule.
 * A body without a known entity is authorized with workflows:view and answered 400.
 */
export async function POST(request: NextRequest) {
  try {
    const body = await readJson(request);
    const entity = z.enum(WORKFLOW_ENTITIES).safeParse((body as { entity?: unknown } | null)?.entity);
    const moduleKey = entity.success ? WORKFLOW_ENTITY_MODULE[entity.data] : null;

    const auth =
      moduleKey && isRoleMatrixModule(moduleKey)
        ? await authorizeCompanyRoute({ moduleKey, action: "edit", feature: "workflows" })
        : await authorizeCompanyRoute({ moduleKey: "workflows", action: "view", feature: "workflows" });
    if (!auth.success) return auth.response;

    const parsed = transitionRecordSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    if (!moduleKey || !isRoleMatrixModule(moduleKey)) {
      // project / task records arrive with M03; until then there is nothing to move.
      return NextResponse.json({ success: false, message: createI18nKey("workflow.recordNotFound") }, { status: 404 });
    }

    const result = await transitionRecord({
      companyId: auth.companyObjectId,
      scope: auth.tenant,
      entity: parsed.data.entity,
      recordId: parsed.data.recordId,
      to: parsed.data.to,
      comment: parsed.data.comment,
      userId: auth.user.id,
      role: auth.user.role ?? "",
      hasEditPermission: auth.permissions.canEdit,
      ipAddress: getClientIp(request),
    });
    if (!result.success) return repositoryFailure(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("[POST /api/workflows/transition]", error);
  }
}
