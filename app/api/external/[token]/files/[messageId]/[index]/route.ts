import { NextRequest } from "next/server";

import { findExternalAttachment } from "@/db/repository/project-message";
import { externalGuard, externalNotFound } from "@/lib/chat/http";
import { internalError } from "@/lib/projects/http";
import { authorizeFileDownload } from "@/lib/storage/authorize-file";
import { attachmentIndexSchema } from "@/validators/project-chat.schema";

export const runtime = "nodejs";

type RouteParams = { params: Promise<{ token: string; messageId: string; index: string }> };

/**
 * GET /api/external/[token]/files/[messageId]/[index] (public-token): 302 to a presigned GET (≤ 300 s) of an
 * attachment of a non-deleted message in a thread the participant belongs to (external, not archived); 404 otherwise.
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const { token, messageId, index } = await params;
    const guard = await externalGuard(request, token);
    if (!guard.ok) return guard.response;
    const { participant } = guard.ctx;
    const parsedIndex = attachmentIndexSchema.safeParse(index);
    if (!parsedIndex.success) return externalNotFound();
    const found = await findExternalAttachment({ companyId: participant.companyId, projectId: participant.projectId, participantId: participant._id, messageId, index: parsedIndex.data });
    if (!found) return externalNotFound();
    const download = await authorizeFileDownload({
      companyId: participant.companyId,
      fileRecord: found.message,
      key: found.attachment.storageKey,
      fileName: found.attachment.originalName ?? "attachment",
      contentType: found.attachment.mimeType,
      disposition: "inline",
    });
    return download.response;
  } catch (error) {
    return internalError("GET /api/external/[token]/files/[messageId]/[index]", error);
  }
}
