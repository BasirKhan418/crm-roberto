import { NextRequest, NextResponse } from "next/server";

import { findMessageAttachment } from "@/db/repository/project-message";
import { CHAT_MODULE, threadGate } from "@/lib/chat/http";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { createI18nKey } from "@/lib/i18n/messages";
import { internalError } from "@/lib/projects/http";
import { authorizeFileDownload } from "@/lib/storage/authorize-file";
import { attachmentIndexSchema } from "@/validators/project-chat.schema";

export const runtime = "nodejs";

type RouteParams = { params: Promise<{ id: string; threadId: string; messageId: string; index: string }> };

/**
 * GET /api/projects/[id]/threads/[threadId]/messages/[messageId]/attachments/[index] (projectChat:view, feature
 * construction): 302 to a presigned GET (≤ 300 s) of the attachment of a visible, non-deleted message; 404 otherwise.
 */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: CHAT_MODULE, action: "view", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id, threadId, messageId, index } = await params;
    const gate = await threadGate(auth, id, threadId);
    if (!gate.ok) return gate.response;
    const notFound = NextResponse.json({ success: false, message: createI18nKey("projectChat.errors.attachmentNotFound") }, { status: 404 });
    const parsedIndex = attachmentIndexSchema.safeParse(index);
    if (!parsedIndex.success) return notFound;
    const found = await findMessageAttachment({ companyId: auth.companyObjectId, threadId: gate.thread._id, messageId, index: parsedIndex.data });
    if (!found) return notFound;
    const download = await authorizeFileDownload({
      companyId: auth.companyId,
      fileRecord: found.message,
      key: found.attachment.storageKey,
      fileName: found.attachment.originalName ?? "attachment",
      contentType: found.attachment.mimeType,
      disposition: "inline",
    });
    return download.response;
  } catch (error) {
    return internalError("GET /api/projects/[id]/threads/[threadId]/messages/[messageId]/attachments/[index]", error);
  }
}
