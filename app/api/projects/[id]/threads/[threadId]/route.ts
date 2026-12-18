import { NextRequest, NextResponse } from "next/server";

import { getThread, updateThread } from "@/db/repository/project-thread";
import { CHAT_MODULE, chatAccessOf, chatFailure, projectGate } from "@/lib/chat/http";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { getClientIp } from "@/utils/api/request";
import { updateThreadSchema } from "@/validators/project-chat.schema";

type RouteParams = { params: Promise<{ id: string; threadId: string }> };

/** GET /api/projects/[id]/threads/[threadId] (projectChat:view, feature construction): one visible thread (else 404). */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: CHAT_MODULE, action: "view", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id, threadId } = await params;
    const gate = await projectGate(auth, id);
    if (!gate.ok) return gate.response;
    const result = await getThread({ companyId: auth.companyObjectId, projectId: gate.project._id, threadId, access: chatAccessOf(auth) });
    if (!result.success) return chatFailure(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("GET /api/projects/[id]/threads/[threadId]", error);
  }
}

/**
 * PATCH /api/projects/[id]/threads/[threadId] (projectChat:edit, feature construction; the thread's creator or
 * projectChat:manage): { title?, memberUserIds?, externalParticipantIds? (external threads only), archived? }.
 */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: CHAT_MODULE, action: "edit", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id, threadId } = await params;
    const gate = await projectGate(auth, id, { write: true });
    if (!gate.ok) return gate.response;
    const parsed = updateThreadSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await updateThread({ companyId: auth.companyObjectId, projectId: gate.project._id, threadId, access: chatAccessOf(auth), input: parsed.data, ipAddress: getClientIp(request) });
    if (!result.success) return chatFailure(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("PATCH /api/projects/[id]/threads/[threadId]", error);
  }
}
