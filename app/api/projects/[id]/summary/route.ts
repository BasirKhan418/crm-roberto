import { NextRequest, NextResponse } from "next/server";

import { getProjectSummary } from "@/db/repository/project";
import "@/lib/business-center/summary-counts";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { canViewProjectFinancials } from "@/lib/financials/access";
import { stripFinancials } from "@/lib/financials/strip";
import { createI18nKey } from "@/lib/i18n/messages";
import { internalError, projectAccessOf } from "@/lib/projects/http";

type RouteParams = { params: Promise<{ id: string }> };

/** GET /api/projects/[id]/summary (projects:view): counts + linked records; money stripped without projectFinancials. */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "projects", action: "view", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const summary = await getProjectSummary({ companyId: auth.companyObjectId, scope: auth.tenant, access: projectAccessOf(auth), id });
    if (!summary) return NextResponse.json({ success: false, message: createI18nKey("projects.notFound") }, { status: 404 });
    return NextResponse.json({ success: true, item: stripFinancials("projectSummary", summary, await canViewProjectFinancials(auth)) });
  } catch (error) {
    return internalError("GET /api/projects/[id]/summary", error);
  }
}
