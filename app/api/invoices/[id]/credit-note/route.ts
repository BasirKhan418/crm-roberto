import { NextRequest, NextResponse } from "next/server";

import { createActivityLog } from "@/db/repository/activity";
import { createCreditNote, findCreditableInvoice } from "@/db/repository/project-billing";
import { billingErrorResponse, localeOfUser } from "@/lib/construction/billing-http";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { creditNoteSchema } from "@/validators/project-billing.schema";
import { createI18nKey } from "@/lib/i18n/messages";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * POST /api/invoices/[id]/credit-note (M07/B5; invoices:manage like the other invoice routes — invoices are not
 * feature-gated; a credit note on a PROJECT invoice (advance / progress / final) also needs the construction feature,
 * 403 "Feature disabled" otherwise) { amountExclTax? | lines?: [{workItemId, quantity}], reason } → 201
 * `{success, item: {_id, invoiceNumber, totals, amountExclTax, quantityReductions}}`.
 * Credit note AV-YYYY-NNN (own series), status "paid", no payment link; the original only gets
 * creditedAmountExclTax += amount. 404 unknown / other company; 409 credit of a credit note, amount above what is
 * left (creditNotes.exceedsInvoice); 400 invalid lines (creditNotes.lineInvalid) or missing reason.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "invoices", action: "manage" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const original = await findCreditableInvoice({ tenant: auth.tenant, invoiceId: id });
    if (!original) return NextResponse.json({ success: false, message: createI18nKey("serverMessages.invoiceNotFound") }, { status: 404 });
    if (original.invoiceKind !== "standard" && original.invoiceKind !== "credit_note" && !auth.company.featureFlags.construction) {
      return NextResponse.json({ success: false, message: "Feature disabled" }, { status: 403 });
    }
    const parsed = creditNoteSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });

    let created;
    try {
      created = await createCreditNote({
        companyId: auth.companyObjectId,
        tenant: auth.tenant,
        userId: auth.user.id,
        invoiceId: id,
        input: parsed.data,
        locale: localeOfUser(auth.user.locale),
      });
    } catch (error) {
      const mapped = billingErrorResponse(error, "creditNotes");
      if (mapped) return mapped;
      throw error;
    }

    await createActivityLog(auth.user.id, {
      action: "invoice_created",
      entityType: "invoice",
      entityName: created.invoiceNumber,
      entityId: created._id,
      metadata: { source: "credit_note", creditNoteOfInvoiceId: String(original._id), amountExclTax: created.amountExclTax },
    });

    return NextResponse.json({ success: true, item: created }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/invoices/[id]/credit-note", error);
  }
}
