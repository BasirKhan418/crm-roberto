import { NextRequest, NextResponse } from "next/server";

import { createFromShortages } from "@/db/repository/purchase-order";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { createI18nKey } from "@/lib/i18n/messages";
import { costVisible, purchaseOrderActor } from "@/lib/materials/api";
import { assertProjectAccess } from "@/lib/projects/access";
import { projectReadOnlyResponse } from "@/lib/projects/write-guard";
import { M06_MONEY_PATHS, stripMoney } from "@/lib/projects/financial-mask";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { fromShortagesSchema } from "@/validators/purchase-order.schema";

/**
 * POST /api/purchase-orders/from-shortages {projectId, requirementIds?} (purchaseOrders:create): one draft per default
 * supplier of the project's short materials; materials without a supplier come back in `unassigned`. A project of
 * another company (or out of reach) → 400 projectId; nothing short → 409.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "purchaseOrders", action: "create", feature: "construction" });
    if (!auth.success) return auth.response;
    const parsed = fromShortagesSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const access = await assertProjectAccess({ companyId: auth.companyObjectId, projectId: parsed.data.projectId, userId: auth.user.id, role: auth.user.role });
    if (!access.ok) return failureResponse({ status: 400, message: createI18nKey("purchaseOrders.invalidReference"), field: "projectId" });
    // Client report 17 Dec 2026 (I4): nothing is ordered for a cancelled or closed project.
    // Client report 18 Dec 2026 I4: shared guard (409, code project_read_only).
    const readOnly = projectReadOnlyResponse(access.project);
    if (readOnly) return readOnly;
    const result = await createFromShortages({
      companyId: auth.companyObjectId,
      scope: auth.tenant,
      actor: await purchaseOrderActor(auth),
      projectId: access.project._id,
      siteAddress: access.project.siteAddress ?? null,
      input: parsed.data,
      ipAddress: getClientIp(request),
    });
    if (!result.success) return failureResponse(result);
    const canView = await costVisible(auth);
    return NextResponse.json({ success: true, items: stripMoney(result.data.items, M06_MONEY_PATHS.purchaseOrder, canView), unassigned: result.data.unassigned }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/purchase-orders/from-shortages", error);
  }
}
