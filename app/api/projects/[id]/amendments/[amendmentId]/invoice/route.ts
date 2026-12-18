import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { invoiceAcceptedAmendment } from "@/db/repository/amendment-invoice";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { constructionFailure, constructionProjectGate } from "@/lib/construction/progress-amendment-http";
import { numberingConflictResponse } from "@/lib/numbering/http";
import { internalError, readJson } from "@/lib/projects/http";
import { trialErrorResponse } from "@/lib/trial/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";

type RouteParams = { params: Promise<{ id: string; amendmentId: string }> };

const bodySchema = z.object({ dueDate: z.coerce.date({ message: "garage.validation.invalidDate" }).nullable().optional() }).strict();

/**
 * POST /api/projects/[id]/amendments/[amendmentId]/invoice { dueDate? } (invoices:create, project access): garage
 * sector §8: the invoice of an ACCEPTED additional-work amendment of a field-service order (201 { invoiceId, invoiceNumber });
 * 409 when not accepted, already invoiced (details.invoiceId) or not a field-service trade.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "invoices", action: "create" });
    if (!auth.success) return auth.response;
    const { id, amendmentId } = await params;
    // Client report 18 Dec 2026 I4: billing the accepted additional work of a closed repair order is part of its final
    // invoicing ("finalInvoice": possible on a closed order, refused on a cancelled one).
    const gate = await constructionProjectGate(auth, id, { write: "finalInvoice" });
    if (!gate.ok) return gate.response;
    const parsed = bodySchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await invoiceAcceptedAmendment({
      companyId: auth.companyObjectId,
      projectId: gate.project._id,
      amendmentId,
      userId: auth.user.id,
      dueDate: parsed.data.dueDate ?? null,
      ipAddress: getClientIp(request),
    });
    if (!result.success) return constructionFailure(result);
    return NextResponse.json({ success: true, item: result.data }, { status: 201 });
  } catch (error) {
    const trialAnswer = trialErrorResponse(error);
    if (trialAnswer) return trialAnswer;
    const conflict = numberingConflictResponse(error);
    if (conflict) return conflict;
    return internalError("POST /api/projects/[id]/amendments/[amendmentId]/invoice", error);
  }
}
