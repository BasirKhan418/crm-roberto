import { NextRequest, NextResponse } from "next/server";

import { findDocumentVersion, recordDocumentDownload } from "@/db/repository/document";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { documentAccessOf } from "@/lib/documents/http";
import { createI18nKey } from "@/lib/i18n/messages";
import { internalError } from "@/lib/projects/http";
import { authorizeFileDownload } from "@/lib/storage/authorize-file";
import { getClientIp } from "@/utils/api/request";

type RouteParams = { params: Promise<{ id: string; versionId: string }> };

/**
 * GET /api/documents/[id]/versions/[versionId]/download (documents:view): 302 to a presigned GET (≤ 300 s,
 * attachment). Another company's, a deleted or an invisible document → 404. Every download is audited.
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "documents", action: "view", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const { id, versionId } = await params;
    const found = await findDocumentVersion({ companyId: auth.companyObjectId, access: await documentAccessOf(auth), id, versionId });
    if (!found) return NextResponse.json({ success: false, message: createI18nKey("documents.notFound") }, { status: 404 });
    const download = await authorizeFileDownload({
      companyId: auth.companyId,
      fileRecord: found.document,
      key: found.version.storageKey,
      fileName: found.version.fileName,
      contentType: found.version.mimeType,
      disposition: "attachment",
    });
    if (download.ok) {
      await recordDocumentDownload({ companyId: auth.companyObjectId, userId: auth.user.id, document: found.document, version: found.version, ipAddress: getClientIp(request) });
    }
    return download.response;
  } catch (error) {
    return internalError("GET /api/documents/[id]/versions/[versionId]/download", error);
  }
}
