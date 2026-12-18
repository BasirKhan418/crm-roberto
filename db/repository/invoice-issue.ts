import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import ActivityLog from "@/db/models/Activity";
import Invoice from "@/db/models/Invoice";
import { createActivityLog } from "@/db/repository/activity";
import { reconcileProjectSchedule } from "@/db/repository/project-billing";
import { type AddressDetails } from "@/lib/address";
import { clientAddressMissing } from "@/lib/invoices/mandatory";

export { clientAddressMissing };
import { invalidateConstructionDashboard } from "@/lib/construction/dashboard-cache";
import { createI18nKey } from "@/lib/i18n/messages";
import { InvoiceNotDraftError, issueDraftInvoice } from "@/lib/invoice-number";
import { projectWriteFailure } from "@/lib/projects/write-guard";
import { scopedFilter, type TenantScope } from "@/lib/tenant";

/**
 * Client report 17 Dec 2026 (I8): issue a draft invoice (the step that makes it a legal document).
 * - Mandatory mentions are checked first: without the client's address the invoice is incomplete, so issuing is
 *   refused with "missing_client_address" unless the user explicitly confirms (`confirmMissingAddress`).
 * - The invoice is dated the day it is issued (a draft prepared earlier keeps its payment term: the due date moves by
 *   the same number of days).
 * - The next number of the series is allocated atomically (issueDraftInvoice); the invoice is locked from then on.
 */
export type IssueInvoiceResult =
  | { ok: true; invoiceNumber: string }
  | { ok: false; status: number; code: "not_found" | "not_draft" | "missing_client_address" | "project_read_only"; message: string };

const DAY_MS = 24 * 60 * 60 * 1000;

/** Issue date and due date: today (start of day), the due date shifted by the same number of days as the date. */
export function issueDates(draft: { date?: Date | null; dueDate?: Date | null }, now: Date): { date: Date; dueDate: Date | null } {
  const today = new Date(now);
  const draftDate = draft.date ? new Date(draft.date) : today;
  const date = draftDate.getTime() < new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime() ? today : draftDate;
  if (!draft.dueDate) return { date, dueDate: null };
  const shift = date.getTime() - draftDate.getTime();
  const dueDate = new Date(new Date(draft.dueDate).getTime() + Math.max(0, Math.round(shift / DAY_MS)) * DAY_MS);
  return { date, dueDate };
}

export async function issueInvoice(params: {
  tenant: TenantScope;
  userId: string;
  invoiceId: string;
  confirmMissingAddress?: boolean;
  now?: Date;
}): Promise<IssueInvoiceResult> {
  await ConnectDb();
  const now = params.now ?? new Date();
  const draft = await Invoice.findOne(scopedFilter(params.tenant, "userId", { _id: params.invoiceId }))
    .select("_id status date dueDate clientSnapshot.address clientSnapshot.addressDetails companyId projectId")
    .lean<{
      _id: unknown;
      status: string;
      date?: Date | null;
      dueDate?: Date | null;
      clientSnapshot?: { address?: string | null; addressDetails?: AddressDetails | null } | null;
      companyId?: unknown;
      projectId?: mongoose.Types.ObjectId | null;
    } | null>();
  if (!draft) return { ok: false, status: 404, code: "not_found", message: createI18nKey("serverMessages.invoiceNotFound") };
  if (draft.status !== "draft") return { ok: false, status: 409, code: "not_draft", message: createI18nKey("invoices.draft.alreadyIssued") };
  // Client report 18 Dec 2026 (I4): a draft prepared for a project that was cancelled since is not issued.
  const projectRefusal = await projectWriteFailure(params.tenant.companyId, draft.projectId, "finalInvoice");
  if (projectRefusal) return { ok: false, status: 409, code: "project_read_only", message: projectRefusal.message };
  if (clientAddressMissing(draft.clientSnapshot) && !params.confirmMissingAddress) {
    return { ok: false, status: 422, code: "missing_client_address", message: createI18nKey("invoices.draft.missingAddress") };
  }

  try {
    const { invoiceNumber } = await issueDraftInvoice({
      companyId: params.tenant.companyId,
      invoiceId: String(draft._id),
      set: issueDates(draft, now),
      now,
    });
    await invalidateConstructionDashboard(params.tenant.companyId);
    // Client report 18 Dec 2026 (B5): an invoice of the Factures module made for a project settles the step of the
    // invoicing schedule it stands for (same amount excl. VAT), like an invoice issued from the project.
    if (draft.projectId) {
      await reconcileProjectSchedule({ companyId: new mongoose.Types.ObjectId(String(params.tenant.companyId)), projectId: draft.projectId }).catch((error) => {
        console.error("[invoice-issue] schedule reconciliation failed", { invoiceId: String(draft._id), error: error instanceof Error ? error.message : String(error) });
      });
    }
    await createActivityLog(params.userId, {
      action: "invoice_issued",
      entityType: "invoice",
      entityName: invoiceNumber,
      entityId: String(draft._id),
      metadata: { missingClientAddress: clientAddressMissing(draft.clientSnapshot) },
    }).catch(() => undefined);
    // Client report 17 Dec 2026 (I8, browser re-test): the history logged while the invoice was a draft ("Facture
    // créée — Brouillon") now names the issued number.
    await ActivityLog.updateMany(
      { companyId: params.tenant.companyId, entityType: "invoice", entityId: draft._id, entityName: /^DRAFT-/ },
      { $set: { entityName: invoiceNumber } }
    ).catch(() => undefined);
    return { ok: true, invoiceNumber };
  } catch (error) {
    if (error instanceof InvoiceNotDraftError) {
      return { ok: false, status: 409, code: "not_draft", message: createI18nKey("invoices.draft.alreadyIssued") };
    }
    throw error;
  }
}
