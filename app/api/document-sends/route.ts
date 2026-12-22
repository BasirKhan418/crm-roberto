import { NextRequest, NextResponse } from "next/server";
import mongoose from "mongoose";

import { listDocumentSends } from "@/db/repository/document-send";
import { authorizeCompanyRoute, authorizeSelfRoute } from "@/lib/company-route-access";
import { createI18nKey } from "@/lib/i18n/messages";
import { internalError } from "@/lib/projects/http";
import { SEND_DOC_MODULE, SEND_HISTORY_GROUP } from "@/lib/send/doc-modules";
import { SEND_DOC_TYPES, type SendDocType } from "@/lib/send/recipients";

/**
 * Client spec 21 Dec 2026 §1.3 (G3): GET /api/document-sends?docType=quote&docId=… → the sends of one document,
 * newest first, with per recipient: role (À / Cc), opened or not and when. Needs `view` on the document's module.
 */
export async function GET(request: NextRequest) {
  try {
    // Signed in and company active first (401 / 403), then the parameters, then the document's module right.
    const session = await authorizeSelfRoute();
    if (!session.success) return session.response;
    const docType = request.nextUrl.searchParams.get("docType") as SendDocType | null;
    const docId = request.nextUrl.searchParams.get("docId") ?? "";
    if (!docType || !SEND_DOC_TYPES.includes(docType) || !mongoose.isValidObjectId(docId)) {
      return NextResponse.json({ success: false, message: createI18nKey("sendDialog.errors.badRequest") }, { status: 400 });
    }
    const auth = await authorizeCompanyRoute({ moduleKey: SEND_DOC_MODULE[docType], action: "view" });
    if (!auth.success) return auth.response;
    const items = await listDocumentSends(auth.companyObjectId, SEND_HISTORY_GROUP[docType] ?? [docType], docId);
    return NextResponse.json({ success: true, items });
  } catch (error) {
    return internalError("GET /api/document-sends", error);
  }
}
