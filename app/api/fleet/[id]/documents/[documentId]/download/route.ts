import { NextRequest, NextResponse } from "next/server";

import { findFleetDocumentVersion } from "@/db/repository/company-fleet";
import { authorizeFleetView } from "@/lib/fleet/http";
import { createI18nKey } from "@/lib/i18n/messages";
import { internalError } from "@/lib/projects/http";
import { authorizeFileDownload } from "@/lib/storage/authorize-file";

type RouteParams = { params: Promise<{ id: string; documentId: string }> };

/**
 * GET /api/fleet/[id]/documents/[documentId]/download (planning:view; ?inline=1 for a photo shown in the page): a
 * short-lived link to the file of a resource (company-checked like every file download).
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeFleetView();
    if (!auth.success) return auth.response;
    const { id, documentId } = await params;
    const found = await findFleetDocumentVersion({ companyId: auth.companyObjectId, id, documentId });
    if (!found) return NextResponse.json({ success: false, message: createI18nKey("documents.notFound") }, { status: 404 });
    const inline = request.nextUrl.searchParams.get("inline") === "1" && found.version.mimeType.startsWith("image/");
    const download = await authorizeFileDownload({
      companyId: auth.companyId,
      fileRecord: found.document,
      key: found.version.storageKey,
      fileName: found.version.fileName,
      contentType: found.version.mimeType,
      disposition: inline ? "inline" : "attachment",
    });
    return download.response;
  } catch (error) {
    return internalError("GET /api/fleet/[id]/documents/[documentId]/download", error);
  }
}
