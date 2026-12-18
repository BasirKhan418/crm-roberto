import { NextRequest, NextResponse } from "next/server";

import { serializeParticipant, updateParticipantPermissions } from "@/db/repository/external-participant";
import { CHAT_MODULE, chatFailure, projectGate } from "@/lib/chat/http";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { getClientIp } from "@/utils/api/request";
import { updateParticipantSchema } from "@/validators/project-chat.schema";

type RouteParams = { params: Promise<{ id: string; participantId: string }> };

/**
 * PATCH /api/projects/[id]/external-participants/[participantId] (projectChat:manage, feature construction):
 * { permissions: { canPost?, canUpload?, canSeeSharedMedia? } } → { item }.
 */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: CHAT_MODULE, action: "manage", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id, participantId } = await params;
    const gate = await projectGate(auth, id, { write: true });
    if (!gate.ok) return gate.response;
    const parsed = updateParticipantSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await updateParticipantPermissions({ companyId: auth.companyObjectId, projectId: gate.project._id, participantId, actorId: auth.user.id, input: parsed.data, ipAddress: getClientIp(request) });
    if (!result.success) return chatFailure(result);
    return NextResponse.json({ success: true, item: serializeParticipant(result.data) });
  } catch (error) {
    return internalError("PATCH /api/projects/[id]/external-participants/[participantId]", error);
  }
}
