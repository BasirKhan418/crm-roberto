import { NextRequest, NextResponse } from "next/server";

import { getTender } from "@/db/repository/tender";
import { removeTenderAttachment, tenderAttachmentFile } from "@/db/repository/tender-response";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError } from "@/lib/projects/http";
import { authorizeFileDownload } from "@/lib/storage/authorize-file";
import { tenderFailureResponse, tenderNotFound } from "@/lib/tenders/http";

type RouteParams = { params: Promise<{ id: string; attachmentId: string }> };

const INLINE_TYPES = new Set(["application/pdf", "image/jpeg", "image/png", "image/webp", "image/heic"]);

/**
 * GET /api/tenders/[id]/attachments/[attachmentId] (tenders:view): 302 to a presigned GET of the attachment (inline
 * for PDFs and images, `?download=1` forces a download). Another company's tender or an unknown file → 404.
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "tenders", action: "view", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id, attachmentId } = await params;
    const tender = await getTender({ companyId: auth.companyObjectId, id });
    if (!tender) return tenderNotFound();
    const file = await tenderAttachmentFile({ companyId: auth.companyObjectId, id, attachmentId });
    if (!file) return tenderNotFound();
    const forceDownload = request.nextUrl.searchParams.get("download") === "1";
    const download = await authorizeFileDownload({
      companyId: auth.companyId,
      fileRecord: tender,
      key: file.storageKey,
      fileName: file.fileName,
      contentType: file.mimeType,
      disposition: !forceDownload && INLINE_TYPES.has(file.mimeType) ? "inline" : "attachment",
    });
    return download.response;
  } catch (error) {
    return internalError("GET /api/tenders/[id]/attachments/[attachmentId]", error);
  }
}

/** DELETE /api/tenders/[id]/attachments/[attachmentId] (tenders:edit): removes the file from the tender. */
export async function DELETE(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "tenders", action: "edit", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id, attachmentId } = await params;
    const result = await removeTenderAttachment({ companyId: auth.companyObjectId, id, actorId: auth.user.id, attachmentId });
    if (!result.success) return tenderFailureResponse(result);
    return NextResponse.json({ success: true });
  } catch (error) {
    return internalError("DELETE /api/tenders/[id]/attachments/[attachmentId]", error);
  }
}
