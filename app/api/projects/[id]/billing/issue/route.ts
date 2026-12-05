import { NextRequest, NextResponse } from "next/server";

import { createActivityLog } from "@/db/repository/activity";
import { issueProjectInvoice } from "@/db/repository/project-billing";
import { billingErrorResponse, billingProjectGate, localeOfUser } from "@/lib/construction/billing-http";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { sendInvoiceDocument } from "@/lib/invoices/send-invoice";
import { internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { billingIssueSchema } from "@/validators/project-billing.schema";
import { createI18nKey } from "@/lib/i18n/messages";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * POST /api/projects/[id]/billing/issue (M07/B5; invoices:create AND projectFinancials:view, feature construction)
 * { kind?, mode?, value?, vatRate?, date?, dueDate?, subject?, notes?, scheduleEntryId?, send?, recipients?, cc?,
 * message? } → 201 `{success, item: {_id, invoiceNumber, invoiceKind, totals, warnings}, send}`.
 * Everything is recomputed server-side in ONE transaction (number from the invoice Counter, invoice, work-item
 * invoiced quantities, schedule entry). 409 billing.nothingToInvoice / billing.advanceExceedsContract (also for the
 * loser of two concurrent issues). With send: true the invoice is then emailed (to `recipients` or the client's
 * billing email); a failed send never undoes the issued invoice (`send.ok: false` + message).
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "invoices", action: "create", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const gate = await billingProjectGate(auth, id);
    if (!gate.ok) return gate.response;
    const parsed = billingIssueSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const input = parsed.data;
    const locale = localeOfUser(auth.user.locale);

    let issued;
    try {
      issued = await issueProjectInvoice({
        companyId: auth.companyObjectId,
        tenant: auth.tenant,
        userId: auth.user.id,
        project: gate.project,
        request: {
          kind: input.kind,
          mode: input.mode,
          value: input.value,
          vatRate: input.vatRate,
          date: input.date,
          dueDate: input.dueDate,
          subject: input.subject,
          notes: input.notes,
          scheduleEntryId: input.scheduleEntryId,
        },
        locale,
      });
    } catch (error) {
      const mapped = billingErrorResponse(error);
      if (mapped) return mapped;
      throw error;
    }

    await createActivityLog(auth.user.id, {
      action: "invoice_created",
      entityType: "invoice",
      entityName: issued.invoiceNumber,
      entityId: issued._id,
      metadata: { source: "project_billing", invoiceKind: issued.invoiceKind, projectId: String(gate.project._id) },
    });

    let send: { ok: boolean; delivery?: "sent" | "queued"; to?: string[]; cc?: string[]; message?: string } | null = null;
    if (input.send) {
      const result = await sendInvoiceDocument({
        tenant: auth.tenant,
        companyId: auth.companyId,
        userId: auth.user.id,
        invoiceId: issued._id,
        input: { locale, sendMode: "normal", to: input.recipients, cc: input.cc, message: input.message ?? undefined },
        appUrl: process.env.NEXT_PUBLIC_APP_URL || request.nextUrl.origin,
      }).catch((error) => {
        console.error("[POST /api/projects/[id]/billing/issue] send failed", error);
        return { ok: false as const, status: 500, message: createI18nKey("serverMessages.internalError") };
      });
      send = result.ok ? { ok: true, delivery: result.delivery, to: result.to, cc: result.cc } : { ok: false, message: result.message };
    }

    return NextResponse.json(
      {
        success: true,
        item: { _id: issued._id, invoiceNumber: issued.invoiceNumber, invoiceKind: issued.invoiceKind, totals: issued.totals, warnings: issued.draft.warnings },
        send,
      },
      { status: 201 }
    );
  } catch (error) {
    return internalError("POST /api/projects/[id]/billing/issue", error);
  }
}
