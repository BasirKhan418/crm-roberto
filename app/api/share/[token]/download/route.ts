import { NextRequest, NextResponse } from "next/server";

import { consumeShareDownload, recordShareAccess, resolvePublicShare } from "@/db/repository/share-link";
import { appBaseUrl } from "@/lib/app-url";
import { loadTenantScope } from "@/lib/company-scope";
import { renderInvoicePdf } from "@/lib/pdf/render-invoice";
import { renderQuotePdf } from "@/lib/pdf/render-quote";
import { shareNotFound, shareRateLimited } from "@/lib/share/public";
import { authorizeFileDownload } from "@/lib/storage/authorize-file";
import { buildContentDisposition } from "@/lib/storage/driver";
import { getClientIp } from "@/utils/api/request";
import { createI18nKey } from "@/lib/i18n/messages";

export const runtime = "nodejs";

type RouteParams = { params: Promise<{ token: string }> };

/**
 * GET /api/share/[token]/download (public-token): counts the download atomically (respecting maxDownloads), then
 * 302 to a presigned GET (≤ 300 s) for a document version, or streams the quote/invoice PDF generated like the
 * authenticated PDF routes. Same 404 rules and rate limit as the metadata endpoint; every access is audited.
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const { token: raw } = await params;
    const token = decodeURIComponent(raw ?? "");
    const limited = await shareRateLimited(request, token);
    if (limited) return limited;
    const locale = request.headers.get("accept-language")?.toLowerCase().startsWith("en") ? "en" : "fr";
    const share = await resolvePublicShare({ token, scopeLoader: loadTenantScope, locale });
    if (!share) return shareNotFound();
    if (!(await consumeShareDownload(share.link))) return shareNotFound();
    await recordShareAccess({ link: share.link, event: "download", ipAddress: getClientIp(request), userAgent: request.headers.get("user-agent") });

    const companyId = String(share.link.companyId);
    if (share.resource.kind === "document_version") {
      const download = await authorizeFileDownload({
        companyId,
        fileRecord: share.resource.document,
        key: share.resource.version.storageKey,
        fileName: share.resource.fileName,
        contentType: share.resource.mimeType,
        disposition: "attachment",
      });
      return download.response;
    }
    const rendered =
      share.resource.kind === "quote_pdf"
        ? await renderQuotePdf({ tenant: share.scope, companyId, userId: String(share.link.createdBy), quoteId: String(share.resource.recordId), locale })
        : await renderInvoicePdf({ tenant: share.scope, companyId, invoiceId: String(share.resource.recordId), locale, appUrl: appBaseUrl(request.nextUrl.origin) });
    if (!rendered) return shareNotFound();
    return new NextResponse(new Uint8Array(rendered.buffer), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": buildContentDisposition("attachment", rendered.fileName),
        "Cache-Control": "no-store",
        "X-Robots-Tag": "noindex, nofollow",
      },
    });
  } catch (error) {
    console.error("[GET /api/share/[token]/download]", error);
    return NextResponse.json({ success: false, message: createI18nKey("serverMessages.internalError") }, { status: 500 });
  }
}
