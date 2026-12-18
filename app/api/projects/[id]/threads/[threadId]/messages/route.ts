import { NextRequest, NextResponse } from "next/server";

import { createMessage, listMessages, serializeInternalMessage } from "@/db/repository/project-message";
import { CHAT_MODULE, chatCompanyOf, chatFailure, threadGate } from "@/lib/chat/http";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { createMessageSchema, messageListQuerySchema } from "@/validators/project-chat.schema";

type RouteParams = { params: Promise<{ id: string; threadId: string }> };

/**
 * GET /api/projects/[id]/threads/[threadId]/messages?before&limit (projectChat:view, feature construction): one page
 * (default 30, max 100) in chronological order; pagination { limit, hasMore, nextBefore } (pass nextBefore as
 * ?before= to load older messages). Attachments are exposed by index + download URL, never by storage key.
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: CHAT_MODULE, action: "view", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id, threadId } = await params;
    const gate = await threadGate(auth, id, threadId);
    if (!gate.ok) return gate.response;
    const parsed = messageListQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await listMessages({ companyId: auth.companyObjectId, thread: gate.thread, viewer: { type: "user", userId: auth.user.id }, query: parsed.data });
    if (!result.success) return chatFailure(result);
    return NextResponse.json({ success: true, items: result.data.items, pagination: result.data.pagination });
  } catch (error) {
    return internalError("GET /api/projects/[id]/threads/[threadId]/messages", error);
  }
}

/**
 * POST /api/projects/[id]/threads/[threadId]/messages (projectChat:create, feature construction):
 * { kind: text|file|voice|video, body ≤ 8000, attachments[] from this thread's presign, mediaIds[] of this project }.
 * voice → voiceMessages (403) + voiceSeconds quota (402); video → videoMessages (403) + videoBytes (402); every stored
 * byte → storageBytes (402). 201 { item }; notifies the thread's members (push) and emails external participants.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: CHAT_MODULE, action: "create", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id, threadId } = await params;
    const gate = await threadGate(auth, id, threadId, { write: true });
    if (!gate.ok) return gate.response;
    const parsed = createMessageSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await createMessage({
      companyId: auth.companyObjectId,
      company: await chatCompanyOf(auth.companyObjectId, auth.company.featureFlags),
      project: { _id: gate.project._id, number: gate.project.number ?? null, name: gate.project.name ?? "", supervisorId: gate.project.supervisorId ?? null, teamUserIds: gate.project.teamUserIds ?? [] },
      thread: gate.thread,
      author: { type: "user", userId: auth.user.id, displayName: String(auth.user.name ?? "") },
      input: parsed.data,
    });
    if (!result.success) return chatFailure(result);
    return NextResponse.json({ success: true, item: serializeInternalMessage(result.data, auth.user.id) }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/projects/[id]/threads/[threadId]/messages", error);
  }
}
