import { NextRequest, NextResponse } from "next/server";
import mongoose from "mongoose";

import { authorizeCompanyRoute, authorizeSelfRoute } from "@/lib/company-route-access";
import { createI18nKey } from "@/lib/i18n/messages";
import { internalError } from "@/lib/projects/http";
import { SEND_DOC_MODULE } from "@/lib/send/doc-modules";
import { prefillRecipientsFor } from "@/lib/send/prefill";
import { SEND_DOC_TYPES, type SendDocType } from "@/lib/send/recipients";

/**
 * Client spec 21 Dec 2026 §1.3 (G3): GET /api/send/prefill?docType=quote&docId=… → {to, cc, suggestions} for the
 * send window (client, "bill to", tender sender + recipients, project contacts, last send). Needs `view` on the
 * document's module.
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
    const prefill = await prefillRecipientsFor(auth.companyObjectId, docType, docId);
    return NextResponse.json({ success: true, ...prefill });
  } catch (error) {
    return internalError("GET /api/send/prefill", error);
  }
}
