import { NextRequest, NextResponse } from "next/server";

import { releaseProjectRetention } from "@/db/repository/project-billing";
import { billingErrorResponse, billingProjectGate } from "@/lib/construction/billing-http";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError } from "@/lib/projects/http";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * POST /api/projects/[id]/billing/retention/release (test report C6; invoices:manage AND projectFinancials:view,
 * feature construction): releases the retenue de garantie withheld on the project's progress / final invoices, so it
 * becomes due (payment statuses recomputed) → `{success, item: {released, amount, invoiceIds}}`; nothing withheld → 409.
 */
export async function POST(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "invoices", action: "manage", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const gate = await billingProjectGate(auth, id, { write: "retentionRelease" });
    if (!gate.ok) return gate.response;
    try {
      const item = await releaseProjectRetention({ companyId: auth.companyObjectId, tenant: auth.tenant, projectId: gate.project._id, userId: auth.user.id });
      return NextResponse.json({ success: true, item });
    } catch (error) {
      const mapped = billingErrorResponse(error);
      if (mapped) return mapped;
      throw error;
    }
  } catch (error) {
    return internalError("POST /api/projects/[id]/billing/retention/release", error);
  }
}
