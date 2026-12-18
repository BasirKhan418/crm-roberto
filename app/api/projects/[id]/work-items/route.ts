import { NextRequest, NextResponse } from "next/server";

import { createManualWorkItem, listProjectWorkItems } from "@/db/repository/work-item";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { canViewProjectFinancials } from "@/lib/financials/access";
import { failureResponse, internalError, projectAccessOf, readJson } from "@/lib/projects/http";
import { serializeWorkItem, serializeWorkItems } from "@/lib/projects/serialize-work-item";
import { createI18nKey } from "@/lib/i18n/messages";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { createWorkItemSchema } from "@/validators/work-item.schema";
import { projectWriteRefusal } from "@/lib/projects/write-guard";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * GET /api/projects/[id]/work-items (projects:view, feature construction): the project's work items in order.
 * Without projectFinancials:view the unit price, VAT rate and contract amount keys are absent.
 */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "projects", action: "view", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const rows = await listProjectWorkItems({ companyId: auth.companyObjectId, access: projectAccessOf(auth), projectId: id });
    if (!rows) return failureResponse({ status: 404, message: createI18nKey("projects.notFound") });
    const canView = await canViewProjectFinancials(auth);
    return NextResponse.json({ success: true, items: serializeWorkItems(rows, canView), total: rows.length });
  } catch (error) {
    return internalError("GET /api/projects/[id]/work-items", error);
  }
}

/**
 * POST /api/projects/[id]/work-items (projects:edit, feature construction), test report C4: adds a work item (or
 * section) by hand to a project created without a quote. 201 { item }; 409 workItems.manualNotForQuoteProject on a
 * quote's project (its contract changes through amendments) and workItems.projectClosed on a completed or
 * cancelled one. Unit price and VAT are kept only with projectFinancials:view AND projects:manage (M03-D66).
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "projects", action: "edit", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    {
      const readOnly = await projectWriteRefusal(auth.companyObjectId, id); // client report 18 Dec 2026 I4
      if (readOnly) return readOnly;
    }
    const parsed = createWorkItemSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const canView = await canViewProjectFinancials(auth);
    const result = await createManualWorkItem({
      companyId: auth.companyObjectId,
      access: projectAccessOf(auth),
      projectId: id,
      userId: auth.user.id,
      input: parsed.data,
      canWriteFinancials: canView && auth.permissions.canManage,
      ipAddress: getClientIp(request),
    });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: serializeWorkItem(result.data, canView) }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/projects/[id]/work-items", error);
  }
}
