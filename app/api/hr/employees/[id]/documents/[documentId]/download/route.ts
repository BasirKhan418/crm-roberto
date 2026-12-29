import { NextRequest, NextResponse } from "next/server";

import { findHrDocument } from "@/db/repository/hr-documents";
import { auditEmployee } from "@/db/repository/hr-employee";
import { authorizeHr } from "@/lib/hr/http";
import { createI18nKey } from "@/lib/i18n/messages";
import { internalError } from "@/lib/projects/http";
import { authorizeFileDownload } from "@/lib/storage/authorize-file";
import { getClientIp } from "@/utils/api/request";

type RouteParams = { params: Promise<{ id: string; documentId: string }> };

/** GET /api/hr/employees/[id]/documents/[documentId]/download (hr:view; a confidential file needs hrConfidential:view): a short-lived link to the file. */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeHr("view");
    if (!auth.success) return auth.response;
    const { id, documentId } = await params;
    const found = await findHrDocument({ companyId: auth.companyObjectId, employeeId: id, documentId, confidential: auth.confidential.view, self: false });
    if (!found) return NextResponse.json({ success: false, message: createI18nKey("hr.errors.recordNotFound") }, { status: 404 });
    const download = await authorizeFileDownload({ companyId: auth.companyId, fileRecord: found, key: found.storageKey, fileName: found.fileName, contentType: found.mimeType, disposition: "attachment" });
    // Every opening of a confidential file is logged.
    if (found.confidential) await auditEmployee({ companyId: auth.companyObjectId, userId: auth.user.id, ipAddress: getClientIp(request) }, id, "downloaded", { record: "document", recordId: documentId });
    return download.response;
  } catch (error) {
    return internalError("GET /api/hr/employees/[id]/documents/[documentId]/download", error);
  }
}
