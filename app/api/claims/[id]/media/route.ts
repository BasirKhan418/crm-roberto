import { NextRequest, NextResponse } from "next/server";

import { setClaimMedia } from "@/db/repository/insurance-claim-documents";
import { claimGate } from "@/lib/garage/claims-http";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { claimMediaSchema } from "@/validators/insurance-claim.schema";

type RouteParams = { params: Promise<{ id: string }> };

/** PUT /api/claims/[id]/media { mediaIds } (projects:edit): the repair-order photos attached to the claim (full list). */
export async function PUT(request: NextRequest, { params }: RouteParams) {
  try {
    const gate = await claimGate(request, "edit");
    if (!gate.ok) return gate.response;
    const { id } = await params;
    const parsed = claimMediaSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await setClaimMedia({ companyId: gate.auth.companyObjectId, actor: gate.actor, claimId: id, mediaIds: parsed.data.mediaIds });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("PUT /api/claims/[id]/media", error);
  }
}
