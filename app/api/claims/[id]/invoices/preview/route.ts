import { NextRequest, NextResponse } from "next/server";

import { previewClaimInvoice } from "@/db/repository/claim-billing";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { claimGate } from "@/lib/garage/claims-http";
import { failureResponse, internalError } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { claimInvoiceSchema } from "@/validators/insurance-claim.schema";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * GET /api/claims/[id]/invoices/preview?payer=insurer|customer (same rights as POST /api/claims/[id]/invoices):
 * garage QA report 18 Dec 2026 (G8), what « Facturer » will create for this payer (recipient, insured, vehicle, lines,
 * VAT, totals, due date). Read-only: no number is reserved. Same 409 answers as the creation.
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const invoices = await authorizeCompanyRoute({ moduleKey: "invoices", action: "create" });
    if (!invoices.success) return invoices.response;
    const gate = await claimGate(request, "view");
    if (!gate.ok) return gate.response;
    const { id } = await params;
    const parsed = claimInvoiceSchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await previewClaimInvoice({
      companyId: gate.auth.companyObjectId,
      actor: gate.actor,
      claimId: id,
      payer: parsed.data.payer,
      locale: parsed.data.locale ?? (gate.auth.user.locale === "en" ? "en" : "fr"),
    });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("GET /api/claims/[id]/invoices/preview", error);
  }
}
