import { NextRequest } from "next/server";

import { participantPermissions } from "@/db/repository/external-participant";
import { findExternalSharedMedia } from "@/db/repository/project-message";
import { externalGuard, externalNotFound } from "@/lib/chat/http";
import { internalError } from "@/lib/projects/http";
import { authorizeFileDownload } from "@/lib/storage/authorize-file";
import { mediaVariantSchema } from "@/validators/project-chat.schema";

export const runtime = "nodejs";

type RouteParams = { params: Promise<{ token: string; mediaId: string }> };

/**
 * GET /api/external/[token]/media/[mediaId]?variant=display|thumb (public-token): 302 to a presigned GET (≤ 300 s)
 * of a project photo shared with externals — only when the media is sharedExternally, the participant has
 * canSeeSharedMedia AND the media is referenced by a message of a thread they belong to; 404 otherwise. Photos are
 * served from their processed copies (display / thumbnail: EXIF and GPS stripped), never the original; other kinds
 * (video, document) from the original file.
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const { token, mediaId } = await params;
    const guard = await externalGuard(request, token);
    if (!guard.ok) return guard.response;
    const { participant } = guard.ctx;
    if (!participantPermissions(participant).canSeeSharedMedia) return externalNotFound();
    const variant = mediaVariantSchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!variant.success) return externalNotFound();
    const media = await findExternalSharedMedia({ companyId: participant.companyId, projectId: participant.projectId, participantId: participant._id, mediaId });
    if (!media) return externalNotFound();
    const isPhoto = media.kind === "photo";
    const key = isPhoto ? (variant.data.variant === "thumb" ? media.thumbnail?.storageKey : media.display?.storageKey) : media.original?.storageKey;
    if (!key) return externalNotFound();
    const download = await authorizeFileDownload({
      companyId: participant.companyId,
      fileRecord: media,
      key,
      fileName: isPhoto ? `${(media.title || "photo").slice(0, 80)}.jpg` : (media.original?.originalName ?? "file"),
      contentType: isPhoto ? "image/jpeg" : (media.original?.mimeType ?? null),
      disposition: "inline",
    });
    return download.response;
  } catch (error) {
    return internalError("GET /api/external/[token]/media/[mediaId]", error);
  }
}
