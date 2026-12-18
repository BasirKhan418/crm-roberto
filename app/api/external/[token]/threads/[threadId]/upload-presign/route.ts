import { NextRequest, NextResponse } from "next/server";

import { participantPermissions } from "@/db/repository/external-participant";
import { findExternalThread } from "@/db/repository/project-thread";
import { chatFailure, externalGuard, externalJson, externalNotFound, EXTERNAL_NO_STORE_HEADERS } from "@/lib/chat/http";
import { prepareChatUpload } from "@/lib/chat/presign";
import { createI18nKey } from "@/lib/i18n/messages";
import { internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { chatPresignSchema } from "@/validators/project-chat.schema";

type RouteParams = { params: Promise<{ token: string; threadId: string }> };

/**
 * POST /api/external/[token]/threads/[threadId]/upload-presign (public-token): { fileName, mimeType, size } →
 * { item: { uploadUrl, storageKey, expiresIn ≤ 300 } } for a key of THIS thread. Needs canPost + canUpload (403);
 * audio / video are refused for externals (400 mimeType); the company's storage quota is checked early (402).
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const { token, threadId } = await params;
    const guard = await externalGuard(request, token, { write: true });
    if (!guard.ok) return guard.response;
    const { participant, company } = guard.ctx;
    const thread = await findExternalThread({ companyId: participant.companyId, projectId: participant.projectId, participantId: participant._id, threadId });
    if (!thread) return externalNotFound();
    const permissions = participantPermissions(participant);
    if (!permissions.canPost || !permissions.canUpload) return externalJson({ success: false, message: createI18nKey("external.uploadDisabled") }, 403);
    const parsed = chatPresignSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400, headers: EXTERNAL_NO_STORE_HEADERS });
    const result = await prepareChatUpload({ companyId: participant.companyId, threadId: thread._id, featureFlags: company.featureFlags, input: parsed.data, external: true });
    if (!result.success) return chatFailure(result);
    return externalJson({ success: true, item: result.data });
  } catch (error) {
    return internalError("POST /api/external/[token]/threads/[threadId]/upload-presign", error);
  }
}
