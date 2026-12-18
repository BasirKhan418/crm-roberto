import { NextRequest, NextResponse } from "next/server";

import { skipScheduleEntry } from "@/db/repository/project-billing";
import { billingErrorResponse, billingProjectGate } from "@/lib/construction/billing-http";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError } from "@/lib/projects/http";

type RouteParams = { params: Promise<{ id: string; entryId: string }> };

/**
 * POST /api/projects/[id]/billing/schedule/[entryId]/skip (M07/B5; invoices:create AND projectFinancials:view,
 * feature construction): a planned / proposed entry → "skipped" (atomic) → `{success, item: schedule}`; issued or
 * already skipped → 409; unknown entry → 404.
 */
export async function POST(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "invoices", action: "create", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id, entryId } = await params;
    const gate = await billingProjectGate(auth, id, { write: true });
    if (!gate.ok) return gate.response;
    try {
      const item = await skipScheduleEntry({ companyId: auth.companyObjectId, projectId: gate.project._id, entryId, userId: auth.user.id });
      return NextResponse.json({ success: true, item });
    } catch (error) {
      const mapped = billingErrorResponse(error);
      if (mapped) return mapped;
      throw error;
    }
  } catch (error) {
    return internalError("POST /api/projects/[id]/billing/schedule/[entryId]/skip", error);
  }
}
