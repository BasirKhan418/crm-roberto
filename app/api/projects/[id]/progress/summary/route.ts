import { NextRequest, NextResponse } from "next/server";

import { getProgressSummary } from "@/db/repository/progress";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { constructionProjectGate, financialsOf } from "@/lib/construction/progress-amendment-http";
import { getBillingSettings } from "@/lib/construction/settings";
import { internalError } from "@/lib/projects/http";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * GET /api/projects/[id]/progress/summary (progress:view, project access): every work item in order with contract /
 * completed / invoiced quantities and percent, plus the project's percentComplete. The money keys (contractValue,
 * completedValue, invoicedValue, notInvoicedValue, totals.W, totals.CT, cents) are ABSENT without
 * projectFinancials:view (technicians never get them).
 * M07/F1: `?include=settings` adds `settings: { allowProgressOverrun }` (the Progress tab warns or blocks an overrun
 * before saving; opt-in, so the default shape is unchanged).
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "progress", action: "view", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const gate = await constructionProjectGate(auth, id);
    if (!gate.ok) return gate.response;
    const summary = await getProgressSummary({ companyId: auth.companyObjectId, projectId: gate.project._id, canViewFinancials: await financialsOf(auth) });
    if (request.nextUrl.searchParams.get("include") === "settings") {
      const settings = await getBillingSettings(auth.companyObjectId);
      return NextResponse.json({ success: true, ...summary, settings: { allowProgressOverrun: settings.allowProgressOverrun } });
    }
    return NextResponse.json({ success: true, ...summary });
  } catch (error) {
    return internalError("GET /api/projects/[id]/progress/summary", error);
  }
}
