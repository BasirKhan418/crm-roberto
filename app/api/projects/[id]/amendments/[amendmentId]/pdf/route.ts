import { NextRequest, NextResponse } from "next/server";

import { findAmendmentPdf } from "@/db/repository/amendment";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { constructionProjectGate } from "@/lib/construction/progress-amendment-http";
import { createI18nKey } from "@/lib/i18n/messages";
import { internalError } from "@/lib/projects/http";
import { authorizeFileDownload } from "@/lib/storage/authorize-file";

type RouteParams = { params: Promise<{ id: string; amendmentId: string }> };

/**
 * GET /api/projects/[id]/amendments/[amendmentId]/pdf?version=signed (amendments:view, project access): 302 to a
 * presigned GET (≤ 300 s) of the sent PDF, or of the signed PDF with `version=signed`; 404 when there is none. The
 * storage key is never returned.
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "amendments", action: "view", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id, amendmentId } = await params;
    const gate = await constructionProjectGate(auth, id);
    if (!gate.ok) return gate.response;
    const signed = request.nextUrl.searchParams.get("version") === "signed";
    const target = await findAmendmentPdf({ companyId: auth.companyObjectId, projectId: gate.project._id, amendmentId, signed });
    if (!target) return NextResponse.json({ success: false, message: createI18nKey("amendments.pdfNotAvailable") }, { status: 404 });
    const download = await authorizeFileDownload({ companyId: auth.companyId, fileRecord: { companyId: target.companyId }, key: target.key, fileName: target.fileName, contentType: "application/pdf", disposition: "inline" });
    return download.response;
  } catch (error) {
    return internalError("GET /api/projects/[id]/amendments/[amendmentId]/pdf", error);
  }
}
