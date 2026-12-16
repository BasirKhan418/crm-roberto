import { NextRequest, NextResponse } from "next/server";

import { portalCustomerRecord, portalSharedDocument, resolvePortalAccess } from "@/db/repository/portal";
import { appBaseUrl } from "@/lib/app-url";
import { loadTenantScope } from "@/lib/company-scope";
import { portalNotFound, portalRateLimited, portalRequestLocale } from "@/lib/garage/portal-http";
import { createI18nKey } from "@/lib/i18n/messages";
import { renderInvoicePdf } from "@/lib/pdf/render-invoice";
import { renderQuotePdf } from "@/lib/pdf/render-quote";
import { authorizeFileDownload } from "@/lib/storage/authorize-file";
import { buildContentDisposition } from "@/lib/storage/driver";

export const runtime = "nodejs";

type RouteParams = { params: Promise<{ token: string; kind: string; fileId: string }> };

/**
 * GET /api/portal/[token]/files/[kind]/[fileId] (public-token): a file of the portal.
 * - quote / invoice (customer links): the PDF of a quote (not draft) or an invoice addressed to the customer;
 * - document (claim links): a document chosen on the link, still on the claim (presigned GET ≤ 300 s).
 * Anything else answers 404.
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const { token: raw, kind, fileId } = await params;
    const token = decodeURIComponent(raw ?? "");
    const limited = await portalRateLimited(request, token);
    if (limited) return limited;
    const access = await resolvePortalAccess(token);
    if (!access) return portalNotFound();
    const companyId = String(access.companyId);

    if (kind === "document") {
      const document = await portalSharedDocument(access, fileId);
      if (!document) return portalNotFound();
      const download = await authorizeFileDownload({ companyId, fileRecord: document.record, key: document.storageKey, fileName: document.fileName, contentType: document.mimeType, disposition: "attachment" });
      return download.response;
    }
    if (kind !== "quote" && kind !== "invoice") return portalNotFound();
    const record = await portalCustomerRecord(access, kind, fileId);
    if (!record) return portalNotFound();
    const tenant = await loadTenantScope(companyId);
    const locale = portalRequestLocale(request);
    const rendered =
      kind === "quote"
        ? await renderQuotePdf({ tenant, companyId, userId: String(record.userId), quoteId: String(record._id), locale })
        : await renderInvoicePdf({ tenant, companyId, invoiceId: String(record._id), locale, appUrl: appBaseUrl(request.nextUrl.origin) });
    if (!rendered) return portalNotFound();
    return new NextResponse(new Uint8Array(rendered.buffer), {
      status: 200,
      headers: { "Content-Type": "application/pdf", "Content-Disposition": buildContentDisposition("attachment", rendered.fileName), "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" },
    });
  } catch (error) {
    console.error("[GET /api/portal/[token]/files]", error);
    return NextResponse.json({ success: false, message: createI18nKey("serverMessages.internalError") }, { status: 500 });
  }
}
