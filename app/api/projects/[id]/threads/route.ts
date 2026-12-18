import { NextRequest, NextResponse } from "next/server";

import { createThread, listThreads } from "@/db/repository/project-thread";
import { CHAT_MODULE, chatAccessOf, chatFailure, projectGate } from "@/lib/chat/http";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { getClientIp } from "@/utils/api/request";
import { createThreadSchema, threadListQuerySchema } from "@/validators/project-chat.schema";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * GET /api/projects/[id]/threads?page&limit&visibility&includeArchived (projectChat:view, feature construction):
 * the threads the caller may see (M06-D10), newest activity first, each with the caller's unreadCount.
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: CHAT_MODULE, action: "view", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const gate = await projectGate(auth, id);
    if (!gate.ok) return gate.response;
    const parsed = threadListQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await listThreads({ companyId: auth.companyObjectId, projectId: gate.project._id, access: chatAccessOf(auth), query: parsed.data });
    return NextResponse.json({ success: true, items: result.items, pagination: result.pagination });
  } catch (error) {
    return internalError("GET /api/projects/[id]/threads", error);
  }
}

/**
 * POST /api/projects/[id]/threads (projectChat:create, feature construction): { title, visibility, memberUserIds?,
 * externalParticipantIds? (external threads only, participants of this project) } → 201 { item }.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: CHAT_MODULE, action: "create", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const gate = await projectGate(auth, id, { write: true });
    if (!gate.ok) return gate.response;
    const parsed = createThreadSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await createThread({ companyId: auth.companyObjectId, projectId: gate.project._id, access: chatAccessOf(auth), input: parsed.data, ipAddress: getClientIp(request) });
    if (!result.success) return chatFailure(result);
    return NextResponse.json({ success: true, item: result.data }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/projects/[id]/threads", error);
  }
}
