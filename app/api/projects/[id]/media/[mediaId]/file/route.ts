import { NextRequest, NextResponse } from "next/server";

import { findMediaFile, recordMediaDownload } from "@/db/repository/project-media";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { createI18nKey } from "@/lib/i18n/messages";
import { projectGate } from "@/lib/media/http";
import { internalError } from "@/lib/projects/http";
import { authorizeFileDownload } from "@/lib/storage/authorize-file";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { mediaFileQuerySchema } from "@/validators/project-media.schema";

type RouteParams = { params: Promise<{ id: string; mediaId: string }> };

/**
 * GET /api/projects/[id]/media/[mediaId]/file?variant=original|display|thumb|preview (projectMedia:view, project
 * access): 302 to a presigned GET (≤ 300 s). A variant the item does not have (video thumbnail, comment, not yet
 * processed) → 404. Original downloads are audited (like document downloads).
 * Client report 18 Dec 2026 I13: "preview" = the display rendition, else the original of a JPEG / PNG / WebP photo shown
 * inline (not audited as a download): a photo is visible before, and without, the processing worker.
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "projectMedia", action: "view", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id, mediaId } = await params;
    const gate = await projectGate(auth, id);
    if (!gate.ok) return gate.response;
    const parsed = mediaFileQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const target = await findMediaFile({ companyId: auth.companyObjectId, projectId: gate.access.project._id, mediaId, variant: parsed.data.variant });
    if (!target) return NextResponse.json({ success: false, message: createI18nKey("projectMedia.fileNotFound") }, { status: 404 });
    const download = await authorizeFileDownload({
      companyId: auth.companyId,
      fileRecord: target.media,
      key: target.key,
      fileName: target.fileName,
      contentType: target.contentType,
      disposition: target.disposition,
    });
    if (download.ok && parsed.data.variant === "original") {
      await recordMediaDownload({ companyId: auth.companyObjectId, userId: auth.user.id, media: target.media, ipAddress: getClientIp(request) });
    }
    return download.response;
  } catch (error) {
    return internalError("GET /api/projects/[id]/media/[mediaId]/file", error);
  }
}
