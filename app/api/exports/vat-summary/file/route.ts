import { NextRequest, NextResponse } from "next/server";

import { parseAccountantExportRequest } from "@/app/api/accountant/exports/_shared";
import { authorizeCompanyExportRoute } from "@/app/api/exports/_shared";
import { fileVatSummary } from "@/lib/accounting/vat-summary-file";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { documentAccessOf } from "@/lib/documents/http";
import { failureResponse, internalError } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";

export const runtime = "nodejs";

/**
 * POST /api/exports/vat-summary/file?period…&type&status&categoryId&locale (client spec 21 Dec 2026 §4.3;
 * financialDashboard:export + feature exports AND documents:create): « Classer dans Documents › TVA » — renders the
 * VAT summary PDF of the period and files it as a company document in TVA › Déclarations {year}.
 */
export async function POST(request: NextRequest) {
  try {
    const exportAuth = await authorizeCompanyExportRoute();
    if (!exportAuth.success) return exportAuth.response;
    const auth = await authorizeCompanyRoute({ moduleKey: "documents", action: "create", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const parsed = parseAccountantExportRequest(request, { allowPdf: true });
    if (!parsed.success) return parsed.response;
    const result = await fileVatSummary({
      companyId: auth.companyObjectId,
      scope: auth.tenant,
      access: await documentAccessOf(auth),
      locale: parsed.data.locale || (auth.user.locale === "en" ? "en" : "fr"),
      type: parsed.data.type || "all",
      status: parsed.data.status,
      categoryId: parsed.data.categoryId,
      period: parsed.data.period,
      ipAddress: getClientIp(request),
    });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/exports/vat-summary/file", error);
  }
}
