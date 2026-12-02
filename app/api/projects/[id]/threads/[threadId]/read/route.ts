import { NextRequest, NextResponse } from "next/server";

import { markThreadRead } from "@/db/repository/project-message";
import { CHAT_MODULE, threadGate } from "@/lib/chat/http";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError } from "@/lib/projects/http";

type RouteParams = { params: Promise<{ id: string; threadId: string }> };

/**
 * POST /api/projects/[id]/threads/[threadId]/read (projectChat:view, feature construction): marks the thread read for
 * the caller (readBy on every message up to now, never twice) → { item: { threadId, unreadCount: 0, marked } }.
 */
export async function POST(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: CHAT_MODULE, action: "view", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id, threadId } = await params;
    const gate = await threadGate(auth, id, threadId);
    if (!gate.ok) return gate.response;
    const result = await markThreadRead({ companyId: auth.companyObjectId, threadId: gate.thread._id, userId: auth.user.id });
    return NextResponse.json({ success: true, item: { threadId: String(gate.thread._id), unreadCount: 0, marked: result.marked } });
  } catch (error) {
    return internalError("POST /api/projects/[id]/threads/[threadId]/read", error);
  }
}
