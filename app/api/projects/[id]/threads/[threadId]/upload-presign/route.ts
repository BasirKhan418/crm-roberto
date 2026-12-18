import { NextRequest, NextResponse } from "next/server";

import { CHAT_MODULE, chatFailure, threadGate } from "@/lib/chat/http";
import { prepareChatUpload } from "@/lib/chat/presign";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { chatPresignSchema } from "@/validators/project-chat.schema";

type RouteParams = { params: Promise<{ id: string; threadId: string }> };

/**
 * POST /api/projects/[id]/threads/[threadId]/upload-presign (projectChat:create, feature construction):
 * { fileName, mimeType, size } → { item: { uploadUrl, storageKey, expiresIn ≤ 300 } } for a key of THIS thread
 * (companies/<cid>/chat/<threadId>/…). Audio needs voiceMessages, video videoMessages (403); quotas early (402).
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: CHAT_MODULE, action: "create", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id, threadId } = await params;
    const gate = await threadGate(auth, id, threadId, { write: true });
    if (!gate.ok) return gate.response;
    const parsed = chatPresignSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await prepareChatUpload({ companyId: auth.companyObjectId, threadId: gate.thread._id, featureFlags: auth.company.featureFlags, input: parsed.data });
    if (!result.success) return chatFailure(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("POST /api/projects/[id]/threads/[threadId]/upload-presign", error);
  }
}
