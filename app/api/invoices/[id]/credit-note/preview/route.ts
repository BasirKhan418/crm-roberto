import { NextRequest, NextResponse } from "next/server";

import { findCreditableInvoice, getCreditNoteContext, previewCreditNote } from "@/db/repository/project-billing";
import { billingErrorResponse } from "@/lib/construction/billing-http";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { creditNotePreviewSchema } from "@/validators/project-billing.schema";
import { createI18nKey } from "@/lib/i18n/messages";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * M07/F3: the credit-note dialog's read-only companion of POST /api/invoices/[id]/credit-note (same access:
 * invoices:manage; a PROJECT invoice (advance / progress / final) also needs the construction feature, 403 otherwise).
 * Nothing is saved and no number is consumed; the credit-note route recomputes everything.
 */
async function gate(id: string) {
  const auth = await authorizeCompanyRoute({ moduleKey: "invoices", action: "manage" });
  if (!auth.success) return { ok: false as const, response: auth.response };
  const original = await findCreditableInvoice({ tenant: auth.tenant, invoiceId: id });
  if (!original) return { ok: false as const, response: NextResponse.json({ success: false, message: createI18nKey("serverMessages.invoiceNotFound") }, { status: 404 }) };
  if (original.invoiceKind !== "standard" && original.invoiceKind !== "credit_note" && !auth.company.featureFlags.construction) {
    return { ok: false as const, response: NextResponse.json({ success: false, message: "Feature disabled" }, { status: 403 }) };
  }
  return { ok: true as const, auth };
}

/**
 * GET /api/invoices/[id]/credit-note/preview → `{success, item: {invoiceId, invoiceNumber, invoiceKind,
 * totalExcludingTax, creditedAmountExclTax, availableExclTax, lines: [{workItemId, number, description, unit,
 * billedQuantity, creditableQuantity}]}}` (lines only for progress / final invoices). 409 for a credit note.
 */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;
    const access = await gate(id);
    if (!access.ok) return access.response;
    try {
      return NextResponse.json({ success: true, item: await getCreditNoteContext({ tenant: access.auth.tenant, invoiceId: id }) });
    } catch (error) {
      const mapped = billingErrorResponse(error, "creditNotes");
      if (mapped) return mapped;
      throw error;
    }
  } catch (error) {
    return internalError("GET /api/invoices/[id]/credit-note/preview", error);
  }
}

/**
 * POST /api/invoices/[id]/credit-note/preview { amountExclTax? | lines?: [{workItemId, quantity}] } → `{success, item:
 * {amountExclTax, totals, vatByRate, quantityReductions, progressLines}}`. Same 400 / 409 as the credit-note route
 * (no reason needed here).
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;
    const access = await gate(id);
    if (!access.ok) return access.response;
    const parsed = creditNotePreviewSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    try {
      return NextResponse.json({ success: true, item: await previewCreditNote({ tenant: access.auth.tenant, invoiceId: id, input: parsed.data }) });
    } catch (error) {
      const mapped = billingErrorResponse(error, "creditNotes");
      if (mapped) return mapped;
      throw error;
    }
  } catch (error) {
    return internalError("POST /api/invoices/[id]/credit-note/preview", error);
  }
}
