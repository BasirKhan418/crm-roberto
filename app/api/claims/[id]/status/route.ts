import { NextRequest, NextResponse } from "next/server";

import { moveClaimStatus } from "@/db/repository/insurance-claim";
import type { ClaimStatus } from "@/lib/garage/claims";
import { claimGate } from "@/lib/garage/claims-http";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { claimStatusSchema } from "@/validators/insurance-claim.schema";

type RouteParams = { params: Promise<{ id: string }> };

/** POST /api/claims/[id]/status { status, note? } (projects:edit): moves the claim (decision statuses go through …/decision). */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const gate = await claimGate(request, "edit");
    if (!gate.ok) return gate.response;
    const { id } = await params;
    const parsed = claimStatusSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await moveClaimStatus({ companyId: gate.auth.companyObjectId, actor: gate.actor, id, status: parsed.data.status as ClaimStatus, note: parsed.data.note ?? null });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("POST /api/claims/[id]/status", error);
  }
}
