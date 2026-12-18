import { NextRequest, NextResponse } from "next/server";

import { createParticipant, listParticipants, serializeParticipant } from "@/db/repository/external-participant";
import { appBaseUrl } from "@/lib/app-url";
import { CHAT_MODULE, chatFailure, projectGate } from "@/lib/chat/http";
import { sendParticipantInvite } from "@/lib/chat/invite";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { getClientIp } from "@/utils/api/request";
import { createParticipantSchema, participantListQuerySchema } from "@/validators/project-chat.schema";

type RouteParams = { params: Promise<{ id: string }> };

/** GET /api/projects/[id]/external-participants?page&limit (projectChat:view, feature construction). Never tokenHash. */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: CHAT_MODULE, action: "view", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const gate = await projectGate(auth, id);
    if (!gate.ok) return gate.response;
    const parsed = participantListQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await listParticipants({ companyId: auth.companyObjectId, projectId: gate.project._id, query: parsed.data });
    return NextResponse.json({ success: true, items: result.items, pagination: result.pagination });
  } catch (error) {
    return internalError("GET /api/projects/[id]/external-participants", error);
  }
}

/**
 * POST /api/projects/[id]/external-participants (projectChat:manage, feature construction):
 * { role, name, email, phone?, clientId?, supplierId?, permissions? } → 201 { item, inviteUrl, emailSent }. The magic
 * link (raw token) is emailed and returned ONCE here for "copy link"; it is never stored nor listed again.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: CHAT_MODULE, action: "manage", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const gate = await projectGate(auth, id, { write: true });
    if (!gate.ok) return gate.response;
    const parsed = createParticipantSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await createParticipant({ companyId: auth.companyObjectId, projectId: gate.project._id, tenant: auth.tenant, actorId: auth.user.id, input: parsed.data, ipAddress: getClientIp(request) });
    if (!result.success) return chatFailure(result);
    const invite = await sendParticipantInvite({
      companyId: auth.companyObjectId,
      participant: result.data.participant,
      token: result.data.token,
      projectName: gate.project.name ?? "",
      inviterName: String(auth.user.name ?? ""),
      baseUrl: appBaseUrl(request.nextUrl.origin),
    });
    return NextResponse.json({ success: true, item: serializeParticipant(result.data.participant), inviteUrl: invite.url, emailSent: invite.emailSent }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/projects/[id]/external-participants", error);
  }
}
