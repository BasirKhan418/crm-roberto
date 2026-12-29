import { NextRequest, NextResponse } from "next/server";

import { DOCUMENT_NOTES_KINDS, type DocumentNotesKind } from "@/lib/company-settings/document-notes";
import { defaultDocumentNotes } from "@/lib/company-settings/server";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError } from "@/lib/custom-fields/http";
import { resolveLocaleFromValue } from "@/lib/i18n/locale";
import { createI18nKey } from "@/lib/i18n/messages";

/**
 * Client report 27 Dec 2026: GET /api/document-notes?kind=quote|invoice|creditNote → the company's default notes, to
 * prefill a new document. Needs `view` on quotes (quote) or invoices: the settings themselves need settings:view.
 */
export async function GET(request: NextRequest) {
  try {
    const kind = request.nextUrl.searchParams.get("kind") as DocumentNotesKind | null;
    const auth = await authorizeCompanyRoute({ moduleKey: kind === "quote" ? "quotes" : "invoices", action: "view" });
    if (!auth.success) return auth.response;
    if (!kind || !DOCUMENT_NOTES_KINDS.includes(kind)) {
      return NextResponse.json({ success: false, message: createI18nKey("sendDialog.errors.badRequest") }, { status: 400 });
    }
    const notes = await defaultDocumentNotes({ companyId: auth.companyId, kind, locale: resolveLocaleFromValue(auth.user.locale, "fr") });
    return NextResponse.json({ success: true, notes });
  } catch (error) {
    return internalError("[GET /api/document-notes]", error);
  }
}
