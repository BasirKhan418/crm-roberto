import { NextRequest, NextResponse } from "next/server";

import { getTender } from "@/db/repository/tender";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError } from "@/lib/projects/http";
import { authorizeFileDownload } from "@/lib/storage/authorize-file";
import { generateOfferLetter } from "@/lib/tenders/answer";
import { tenderFailureResponse, tenderNotFound, toTenderView } from "@/lib/tenders/http";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * POST /api/tenders/[id]/offer-letter (tenders:edit, feature construction) — client spec 21 Dec 2026 §2.4: (re)builds
 * the cover letter (« lettre d'offre »): totals HT, discount, VAT, TTC, validity, lead time and reservations. The original stays untouched.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "tenders", action: "edit", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const result = await generateOfferLetter({ companyId: auth.companyObjectId, id, actorId: auth.user.id, locale: request.nextUrl.searchParams.get("locale") === "en" ? "en" : "fr" });
    if (!result.success) return tenderFailureResponse(result);
    const { tender, ...rest } = result.data;
    return NextResponse.json({ success: true, ...rest, file: { fileName: rest.file.fileName, mimeType: rest.file.mimeType, sizeBytes: rest.file.sizeBytes, generatedAt: rest.file.generatedAt }, tender: toTenderView(tender) });
  } catch (error) {
    if ((error as { name?: string } | null)?.name === "TrialLimitError") return NextResponse.json({ success: false, message: (error as Error).message }, { status: 402 });
    return internalError("POST /api/tenders/[id]/offer-letter", error);
  }
}

/** GET /api/tenders/[id]/offer-letter (tenders:view): 302 to a short presigned download of the last generated file. */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "tenders", action: "view", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const tender = await getTender({ companyId: auth.companyObjectId, id });
    const file = tender?.offerLetter;
    if (!tender || !file?.storageKey) return tenderNotFound();
    const download = await authorizeFileDownload({
      companyId: auth.companyId,
      fileRecord: tender,
      key: file.storageKey,
      fileName: file.fileName,
      contentType: file.mimeType,
      disposition: request.nextUrl.searchParams.get("download") === "1" || file.mimeType !== "application/pdf" ? "attachment" : "inline",
    });
    return download.response;
  } catch (error) {
    return internalError("GET /api/tenders/[id]/offer-letter", error);
  }
}
