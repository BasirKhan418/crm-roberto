import { NextRequest, NextResponse } from "next/server";

import { listProjectWorkItems } from "@/db/repository/work-item";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { canViewProjectFinancials } from "@/lib/financials/access";
import { failureResponse, internalError, projectAccessOf } from "@/lib/projects/http";
import { serializeWorkItems } from "@/lib/projects/serialize-work-item";
import { createI18nKey } from "@/lib/i18n/messages";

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
