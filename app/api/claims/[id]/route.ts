import { NextRequest, NextResponse } from "next/server";

import { deleteClaim, getClaim, updateClaim } from "@/db/repository/insurance-claim";
import { createI18nKey } from "@/lib/i18n/messages";
import { claimGate } from "@/lib/garage/claims-http";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { updateClaimSchema } from "@/validators/insurance-claim.schema";

type RouteParams = { params: Promise<{ id: string }> };

/** GET /api/claims/[id] (projects:view): the claim with its documents and history (amounts with projectFinancials:view). */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const gate = await claimGate(request, "view");
    if (!gate.ok) return gate.response;
    const { id } = await params;
    const item = await getClaim({ companyId: gate.auth.companyObjectId, actor: gate.actor, id });
    if (!item) return NextResponse.json({ success: false, message: createI18nKey("garage.claims.errors.notFound") }, { status: 404 });
    return NextResponse.json({ success: true, item });
  } catch (error) {
    return internalError("GET /api/claims/[id]", error);
  }
}

/** PATCH /api/claims/[id] (projects:edit): claim details (customer and vehicle are fixed). */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const gate = await claimGate(request, "edit");
    if (!gate.ok) return gate.response;
    const { id } = await params;
    const parsed = updateClaimSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await updateClaim({ companyId: gate.auth.companyObjectId, actor: gate.actor, id, input: parsed.data });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("PATCH /api/claims/[id]", error);
  }
}

/** DELETE /api/claims/[id] (projects:delete): soft delete; invoiced / settled claims are kept (409). */
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const gate = await claimGate(request, "delete");
    if (!gate.ok) return gate.response;
    const { id } = await params;
    const result = await deleteClaim({ companyId: gate.auth.companyObjectId, actor: gate.actor, id });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("DELETE /api/claims/[id]", error);
  }
}
