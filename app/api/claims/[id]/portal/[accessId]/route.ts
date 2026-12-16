import { NextRequest, NextResponse } from "next/server";

import { loadPortalClaim, revokePortalAccess } from "@/db/repository/portal";
import { claimGate } from "@/lib/garage/claims-http";
import { createI18nKey } from "@/lib/i18n/messages";
import { failureResponse, internalError } from "@/lib/projects/http";

type RouteParams = { params: Promise<{ id: string; accessId: string }> };

/** DELETE /api/claims/[id]/portal/[accessId] (projects:edit, garages): revokes an insurer / expert portal link. */
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const gate = await claimGate(request, "edit");
    if (!gate.ok) return gate.response;
    const { id, accessId } = await params;
    if (!(await loadPortalClaim(gate.auth.companyObjectId, id, gate.actor.projectIds))) return NextResponse.json({ success: false, message: createI18nKey("garage.claims.errors.notFound") }, { status: 404 });
    const revoked = await revokePortalAccess({ companyId: gate.auth.companyObjectId, target: { kind: "claim", claimId: id }, accessId, userId: gate.auth.user.id, ip: gate.actor.ip });
    if (!revoked.success) return failureResponse(revoked);
    return NextResponse.json({ success: true, item: revoked.data });
  } catch (error) {
    return internalError("DELETE /api/claims/[id]/portal/[accessId]", error);
  }
}
