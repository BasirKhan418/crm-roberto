import { NextRequest, NextResponse } from "next/server";

import mongoose from "mongoose";

import PortalAccess from "@/db/models/PortalAccess";
import { appendClaimHistory } from "@/db/repository/insurance-claim";
import { loadPortalClaim, revokePortalAccess } from "@/db/repository/portal";
import { claimGate } from "@/lib/garage/claims-http";
import { createI18nKey } from "@/lib/i18n/messages";
import { failureResponse, internalError } from "@/lib/projects/http";

type RouteParams = { params: Promise<{ id: string; accessId: string }> };

/** The claim's links still active (not revoked) before this request. */
async function activeAccessIds(companyId: mongoose.Types.ObjectId, claimId: string): Promise<string[]> {
  const rows = await PortalAccess.find({ companyId, claimId: new mongoose.Types.ObjectId(claimId), revokedAt: null }).select("_id").lean<Array<{ _id: unknown }>>();
  return rows.map((row) => String(row._id));
}
const revokedBefore = (active: string[], accessId: string) => active.includes(accessId);

/** DELETE /api/claims/[id]/portal/[accessId] (projects:edit, garages): revokes an insurer / expert portal link. */
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const gate = await claimGate(request, "edit");
    if (!gate.ok) return gate.response;
    const { id, accessId } = await params;
    const claim = await loadPortalClaim(gate.auth.companyObjectId, id, gate.actor.projectIds);
    if (!claim) return NextResponse.json({ success: false, message: createI18nKey("garage.claims.errors.notFound") }, { status: 404 });
    const wasActive = revokedBefore(await activeAccessIds(gate.auth.companyObjectId, id), accessId);
    const revoked = await revokePortalAccess({ companyId: gate.auth.companyObjectId, target: { kind: "claim", claimId: id }, accessId, userId: gate.auth.user.id, ip: gate.actor.ip });
    if (!revoked.success) return failureResponse(revoked);
    // Garage report 18 Dec 2026 (RG9): the revocation is written in the claim's history (once, not on a repeat).
    if (wasActive) {
      await appendClaimHistory({
        companyId: gate.auth.companyObjectId,
        claimId: claim._id,
        actor: gate.actor,
        entry: { kind: "link_revoked", note: revoked.data.email ?? null, data: { portalAccessId: accessId, recipient: revoked.data.recipient ?? null } },
      });
    }
    return NextResponse.json({ success: true, item: revoked.data });
  } catch (error) {
    return internalError("DELETE /api/claims/[id]/portal/[accessId]", error);
  }
}
