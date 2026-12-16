import { NextRequest, NextResponse } from "next/server";

import { recordClaimDecision } from "@/db/repository/insurance-claim";
import { claimGate } from "@/lib/garage/claims-http";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { claimDecisionSchema } from "@/validators/insurance-claim.schema";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * POST /api/claims/[id]/decision { kind, repairAmount?, approvedAmount?, deductibleAmount?, reason? } (projects:edit +
 * projectFinancials:view): the insurer's decision; insurer and customer shares are computed (cents excl. VAT).
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const gate = await claimGate(request, "edit");
    if (!gate.ok) return gate.response;
    const { id } = await params;
    const parsed = claimDecisionSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await recordClaimDecision({ companyId: gate.auth.companyObjectId, actor: gate.actor, id, input: parsed.data });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("POST /api/claims/[id]/decision", error);
  }
}
