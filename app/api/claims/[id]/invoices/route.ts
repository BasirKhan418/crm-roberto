import { NextRequest, NextResponse } from "next/server";

import { invoiceClaimPayer } from "@/db/repository/claim-billing";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { claimGate } from "@/lib/garage/claims-http";
import { numberingConflictResponse } from "@/lib/numbering/http";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { trialErrorResponse } from "@/lib/trial/http";
import { buildValidationError } from "@/utils/api/validation";
import { claimInvoiceSchema } from "@/validators/insurance-claim.schema";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * POST /api/claims/[id]/invoices { payer } (projects:view + invoices:create + projectFinancials:view): the invoice of
 * one payer of the claim (§15), exactly its allocated amount. 409 when there is no decision, nothing to invoice, no
 * insurer, or the payer is already invoiced (details.invoiceId).
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const invoices = await authorizeCompanyRoute({ moduleKey: "invoices", action: "create" });
    if (!invoices.success) return invoices.response;
    const gate = await claimGate(request, "view");
    if (!gate.ok) return gate.response;
    const { id } = await params;
    const parsed = claimInvoiceSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await invoiceClaimPayer({
      companyId: gate.auth.companyObjectId,
      actor: gate.actor,
      claimId: id,
      payer: parsed.data.payer,
      locale: parsed.data.locale ?? (gate.auth.user.locale === "en" ? "en" : "fr"),
    });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data }, { status: 201 });
  } catch (error) {
    const trialAnswer = trialErrorResponse(error);
    if (trialAnswer) return trialAnswer;
    const conflict = numberingConflictResponse(error);
    if (conflict) return conflict;
    return internalError("POST /api/claims/[id]/invoices", error);
  }
}
