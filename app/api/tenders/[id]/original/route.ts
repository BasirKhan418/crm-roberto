import { NextRequest } from "next/server";

import { getTender } from "@/db/repository/tender";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError } from "@/lib/projects/http";
import { authorizeFileDownload } from "@/lib/storage/authorize-file";
import { tenderNotFound } from "@/lib/tenders/http";

type RouteParams = { params: Promise<{ id: string }> };

const INLINE_TYPES = new Set(["application/pdf", "image/jpeg", "image/png", "image/webp", "image/heic"]);

/**
 * GET /api/tenders/[id]/original (tenders:view, feature construction): 302 to a presigned GET (≤ 300 s) of the
 * untouched original; inline for PDFs and images (viewer), attachment otherwise. Another company's → 404.
 * `?download=1` forces an attachment.
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "tenders", action: "view", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const tender = await getTender({ companyId: auth.companyObjectId, id });
    if (!tender) return tenderNotFound();
    const forceDownload = request.nextUrl.searchParams.get("download") === "1";
    const download = await authorizeFileDownload({
      companyId: auth.companyId,
      fileRecord: tender,
      key: tender.original.storageKey,
      fileName: tender.original.fileName,
      contentType: tender.original.mimeType,
      disposition: !forceDownload && INLINE_TYPES.has(tender.original.mimeType) ? "inline" : "attachment",
    });
    return download.response;
  } catch (error) {
    return internalError("GET /api/tenders/[id]/original", error);
  }
}
