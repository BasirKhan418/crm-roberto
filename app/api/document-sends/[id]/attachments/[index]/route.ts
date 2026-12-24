import { NextRequest, NextResponse } from "next/server";
import mongoose from "mongoose";

import { sentFiles } from "@/db/repository/document-send";
import { authorizeCompanyRoute, authorizeSelfRoute } from "@/lib/company-route-access";
import { createI18nKey } from "@/lib/i18n/messages";
import { internalError } from "@/lib/projects/http";
import { SEND_DOC_MODULE } from "@/lib/send/doc-modules";
import { authorizeFileDownload } from "@/lib/storage/authorize-file";

type RouteParams = { params: Promise<{ id: string; index: string }> };

const notFound = () => NextResponse.json({ success: false, message: createI18nKey("serverMessages.attachmentNotFound") }, { status: 404 });

/**
 * Client report 24 Dec 2026 P1-04: GET /api/document-sends/[id]/attachments/[index] → 302 to a short presigned download
 * of a file exactly as it was sent. Needs `view` on the module of the document; another company's send → 404.
 */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const session = await authorizeSelfRoute();
    if (!session.success) return session.response;
    const { id, index } = await params;
    if (!mongoose.isValidObjectId(id) || !/^\d{1,3}$/.test(index)) return notFound();
    const sent = await sentFiles(session.companyObjectId, id);
    const file = sent?.files[Number(index)] ?? null;
    if (!sent || !file) return notFound();
    const auth = await authorizeCompanyRoute({ moduleKey: SEND_DOC_MODULE[sent.docType], action: "view" });
    if (!auth.success) return auth.response;
    const download = await authorizeFileDownload({
      companyId: auth.companyId,
      fileRecord: { companyId: session.companyId },
      key: file.storageKey,
      fileName: file.name,
      contentType: file.mimeType,
      disposition: file.mimeType === "application/pdf" ? "inline" : "attachment",
    });
    return download.response;
  } catch (error) {
    return internalError("GET /api/document-sends/[id]/attachments/[index]", error);
  }
}
