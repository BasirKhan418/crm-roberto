import { NextRequest, NextResponse } from "next/server";

import { deleteMessage, editMessage, serializeInternalMessage } from "@/db/repository/project-message";
import { CHAT_MODULE, chatFailure, threadGate } from "@/lib/chat/http";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { getClientIp } from "@/utils/api/request";
import { editMessageSchema } from "@/validators/project-chat.schema";

type RouteParams = { params: Promise<{ id: string; threadId: string; messageId: string }> };

/**
 * PATCH /api/projects/[id]/threads/[threadId]/messages/[messageId] (projectChat:edit, feature construction):
 * { body }: the author edits their own message within 15 minutes (editedAt set); otherwise 403.
 */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: CHAT_MODULE, action: "edit", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id, threadId, messageId } = await params;
    const gate = await threadGate(auth, id, threadId, { write: true });
    if (!gate.ok) return gate.response;
    const parsed = editMessageSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await editMessage({ companyId: auth.companyObjectId, thread: gate.thread, messageId, userId: auth.user.id, body: parsed.data.body, ipAddress: getClientIp(request) });
    if (!result.success) return chatFailure(result);
    return NextResponse.json({ success: true, item: serializeInternalMessage(result.data, auth.user.id) });
  } catch (error) {
    return internalError("PATCH /api/projects/[id]/threads/[threadId]/messages/[messageId]", error);
  }
}

/**
 * DELETE /api/projects/[id]/threads/[threadId]/messages/[messageId] (projectChat:edit, feature construction): soft
 * delete by the author, or by projectChat:manage (moderation); otherwise 403.
 */
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: CHAT_MODULE, action: "edit", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id, threadId, messageId } = await params;
    const gate = await threadGate(auth, id, threadId, { write: true });
    if (!gate.ok) return gate.response;
    const result = await deleteMessage({ companyId: auth.companyObjectId, thread: gate.thread, messageId, userId: auth.user.id, canManage: auth.permissions.canManage, ipAddress: getClientIp(request) });
    if (!result.success) return chatFailure(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("DELETE /api/projects/[id]/threads/[threadId]/messages/[messageId]", error);
  }
}
