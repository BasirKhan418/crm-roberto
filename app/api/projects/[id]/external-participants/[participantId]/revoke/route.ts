import { NextRequest, NextResponse } from "next/server";

import { revokeParticipant, serializeParticipant } from "@/db/repository/external-participant";
import { CHAT_MODULE, chatFailure, projectGate } from "@/lib/chat/http";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";

type RouteParams = { params: Promise<{ id: string; participantId: string }> };

/**
 * POST /api/projects/[id]/external-participants/[participantId]/revoke (projectChat:manage, feature construction):
 * the magic link stops working at once (every /api/external route → 404). Already revoked → 409.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: CHAT_MODULE, action: "manage", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id, participantId } = await params;
    const gate = await projectGate(auth, id);
    if (!gate.ok) return gate.response;
    const result = await revokeParticipant({ companyId: auth.companyObjectId, projectId: gate.project._id, participantId, actorId: auth.user.id, ipAddress: getClientIp(request) });
    if (!result.success) return chatFailure(result);
    return NextResponse.json({ success: true, item: serializeParticipant(result.data) });
  } catch (error) {
    return internalError("POST /api/projects/[id]/external-participants/[participantId]/revoke", error);
  }
}
