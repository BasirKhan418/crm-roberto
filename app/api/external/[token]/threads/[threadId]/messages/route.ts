import { NextRequest, NextResponse } from "next/server";

import { participantPermissions } from "@/db/repository/external-participant";
import { createMessage, listMessages, serializeExternalMessage } from "@/db/repository/project-message";
import { findExternalThread } from "@/db/repository/project-thread";
import { chatFailure, externalGuard, externalJson, externalNotFound, EXTERNAL_NO_STORE_HEADERS } from "@/lib/chat/http";
import { createI18nKey } from "@/lib/i18n/messages";
import { internalError, readJson } from "@/lib/projects/http";
import { getCompanyQuotas } from "@/lib/usage/quotas";
import { buildValidationError } from "@/utils/api/validation";
import { externalMessageSchema, messageListQuerySchema } from "@/validators/project-chat.schema";

type RouteParams = { params: Promise<{ token: string; threadId: string }> };

/**
 * GET /api/external/[token]/threads/[threadId]/messages?before&limit (public-token): one page of a thread the
 * participant belongs to (external, not archived); display names only, shared media only when allowed. An internal
 * thread, another project's or company's thread → neutral 404.
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const { token, threadId } = await params;
    const guard = await externalGuard(request, token);
    if (!guard.ok) return guard.response;
    const { participant } = guard.ctx;
    const thread = await findExternalThread({ companyId: participant.companyId, projectId: participant.projectId, participantId: participant._id, threadId });
    if (!thread) return externalNotFound();
    const parsed = messageListQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400, headers: EXTERNAL_NO_STORE_HEADERS });
    const result = await listMessages({
      companyId: participant.companyId,
      thread,
      viewer: { type: "external", participantId: String(participant._id), canSeeSharedMedia: participantPermissions(participant).canSeeSharedMedia },
      query: parsed.data,
    });
    if (!result.success) return chatFailure(result);
    return externalJson({ success: true, items: result.data.items, pagination: result.data.pagination });
  } catch (error) {
    return internalError("GET /api/external/[token]/threads/[threadId]/messages", error);
  }
}

/**
 * POST /api/external/[token]/threads/[threadId]/messages (public-token; 20 posts/min per IP + 60 req/min per token):
 * { kind: text|file, body, attachments[] from this thread's external presign }. Needs canPost (403), attachments need
 * canUpload (403); voice / video are never accepted from externals (400 on kind). 201 { item }; internal members
 * are notified.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const { token, threadId } = await params;
    const guard = await externalGuard(request, token, { messagePost: true, write: true });
    if (!guard.ok) return guard.response;
    const { participant, company, project } = guard.ctx;
    const thread = await findExternalThread({ companyId: participant.companyId, projectId: participant.projectId, participantId: participant._id, threadId });
    if (!thread) return externalNotFound();
    const permissions = participantPermissions(participant);
    if (!permissions.canPost) return externalJson({ success: false, message: createI18nKey("external.postingDisabled") }, 403);
    const parsed = externalMessageSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400, headers: EXTERNAL_NO_STORE_HEADERS });
    if (parsed.data.attachments.length > 0 && !permissions.canUpload) return externalJson({ success: false, message: createI18nKey("external.uploadDisabled") }, 403);
    const result = await createMessage({
      companyId: participant.companyId,
      company: { name: company.name, ownerUserId: company.ownerUserId, featureFlags: company.featureFlags, quotas: await getCompanyQuotas(participant.companyId) },
      project: { _id: project._id, number: project.number, name: project.name, supervisorId: project.supervisorId ?? null, teamUserIds: project.teamUserIds ?? [] },
      thread,
      author: { type: "external", participantId: String(participant._id), displayName: participant.name },
      input: { ...parsed.data, mediaIds: [] },
    });
    if (!result.success) return chatFailure(result);
    return externalJson({ success: true, item: serializeExternalMessage(result.data, String(participant._id), new Map()) }, 201);
  } catch (error) {
    return internalError("POST /api/external/[token]/threads/[threadId]/messages", error);
  }
}

