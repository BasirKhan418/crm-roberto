import { NextRequest, NextResponse } from "next/server";

import { getBillingSummary } from "@/db/repository/project-billing";
import { billingProjectGate } from "@/lib/construction/billing-http";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError } from "@/lib/projects/http";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * GET /api/projects/[id]/billing/summary (M07/B5; projectFinancials:view, feature construction) → `{success, item}`:
 * C0, A, CT, W, I, ADV, REC, WB, INV_TTC, PAID, OUT, R, WNI, percentComplete (cents, from project-finance.ts),
 * perWorkItem, the project's invoices and credit notes, and the invoicing schedule.
 */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "projectFinancials", action: "view", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const gate = await billingProjectGate(auth, id);
    if (!gate.ok) return gate.response;
    const item = await getBillingSummary({ companyId: auth.companyObjectId, tenant: auth.tenant, projectId: gate.project._id });
    return NextResponse.json({ success: true, item });
  } catch (error) {
    return internalError("GET /api/projects/[id]/billing/summary", error);
  }
}
