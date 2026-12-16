import { NextRequest, NextResponse } from "next/server";

import { getClaimBilling } from "@/db/repository/claim-billing";
import { claimGate } from "@/lib/garage/claims-http";
import { failureResponse, internalError } from "@/lib/projects/http";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * GET /api/claims/[id]/billing (projects:view + projectFinancials:view): the payer table of a claim (§15): per payer
 * (insurer, customer) the allocated amount, its invoice, received and outstanding.
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const gate = await claimGate(request, "view");
    if (!gate.ok) return gate.response;
    const { id } = await params;
    const result = await getClaimBilling({ companyId: gate.auth.companyObjectId, actor: gate.actor, claimId: id });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("GET /api/claims/[id]/billing", error);
  }
}
