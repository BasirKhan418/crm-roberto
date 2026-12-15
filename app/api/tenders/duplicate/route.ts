import { NextRequest, NextResponse } from "next/server";

import { findTenderDuplicate } from "@/db/repository/tender";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { createI18nKey } from "@/lib/i18n/messages";
import { internalError } from "@/lib/projects/http";

const SHA256 = /^[a-f0-9]{64}$/;

/**
 * GET /api/tenders/duplicate?sha256=<hex> (tenders:view, feature construction), v3 I24: the latest tender of the
 * company made from the same file, or null. The upload dialog hashes the chosen file in the browser and warns
 * before importing it again.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "tenders", action: "view", feature: "construction" });
    if (!auth.success) return auth.response;
    const sha256 = (request.nextUrl.searchParams.get("sha256") ?? "").trim().toLowerCase();
    if (!SHA256.test(sha256)) {
      const message = createI18nKey("tenders.validation.sha256Invalid");
      return NextResponse.json({ success: false, message, errors: [{ field: "sha256", message, code: "custom" }] }, { status: 400 });
    }
    const item = await findTenderDuplicate({ companyId: auth.companyObjectId, sha256 });
    return NextResponse.json({ success: true, item });
  } catch (error) {
    return internalError("GET /api/tenders/duplicate", error);
  }
}
