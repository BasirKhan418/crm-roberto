import { NextRequest, NextResponse } from "next/server";

import { renewParticipant, serializeParticipant } from "@/db/repository/external-participant";
import { appBaseUrl } from "@/lib/app-url";
import { CHAT_MODULE, chatFailure, projectGate } from "@/lib/chat/http";
import { sendParticipantInvite } from "@/lib/chat/invite";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";

type RouteParams = { params: Promise<{ id: string; participantId: string }> };

/**
 * POST /api/projects/[id]/external-participants/[participantId]/renew (projectChat:manage, feature construction):
 * new token, valid 90 more days (a revoked participant is re-enabled); the old link answers 404 immediately.
 * → { item, inviteUrl, emailSent } (the new link is emailed and returned once).
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: CHAT_MODULE, action: "manage", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id, participantId } = await params;
    const gate = await projectGate(auth, id, { write: true });
    if (!gate.ok) return gate.response;
    const result = await renewParticipant({ companyId: auth.companyObjectId, projectId: gate.project._id, participantId, actorId: auth.user.id, ipAddress: getClientIp(request) });
    if (!result.success) return chatFailure(result);
    const invite = await sendParticipantInvite({
      companyId: auth.companyObjectId,
      participant: result.data.participant,
      token: result.data.token,
      projectName: gate.project.name ?? "",
      inviterName: String(auth.user.name ?? ""),
      baseUrl: appBaseUrl(request.nextUrl.origin),
    });
    return NextResponse.json({ success: true, item: serializeParticipant(result.data.participant), inviteUrl: invite.url, emailSent: invite.emailSent });
  } catch (error) {
    return internalError("POST /api/projects/[id]/external-participants/[participantId]/renew", error);
  }
}
