/**
 * KI-004 / M07-D15: the processor of a "document-delivery" job (workers/document-delivery-worker.ts, and the inline
 * fallback when a job cannot be queued). Renders the PDF from the props the request prepared, sends the email with
 * it attached, then records the send exactly like the inline route does:
 *   quote   → status "sent" (from draft / rejected) + activity "quote_sent";
 *   invoice → sentAt + sendHistory.
 * A failure throws (BullMQ retries it); the last failure is logged with the record reference, and the record does not
 * show "sent", so the user sees it was not delivered and can send again. Server-only.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Invoice from "@/db/models/Invoice";
import { createActivityLog } from "@/db/repository/activity";
import { markDocumentSend } from "@/db/repository/document-send";
import { updateQuoteStatusById } from "@/db/repository/quote";
import { loadTenantScope } from "@/lib/company-scope";
import { sendInvoice, sendQuoteEmail } from "@/lib/email";
import { renderPdfSpec, type DeliveryAfter, type DeliveryEmail, type DocumentDeliveryJobData } from "@/lib/pdf/delivery";
import { scopedFilter, type TenantScope } from "@/lib/tenant";

export async function sendDeliveryEmail(email: DeliveryEmail, pdfBuffer: Buffer): Promise<void> {
  if (email.kind === "quote") await sendQuoteEmail({ ...email.params, pdfBuffer });
  else await sendInvoice({ ...email.params, pdfBuffer });
}

/** Records a delivered send (shared by the inline invoice path and the worker). */
export async function recordDelivery(params: { tenant: TenantScope; companyId: string; userId: string; record: DocumentDeliveryJobData["record"]; after: DeliveryAfter; sentAt?: Date }): Promise<void> {
  await ConnectDb();
  const sentAt = params.sentAt ?? new Date();
  // Client spec 21 Dec 2026 §1.3 (G3): the per-recipient send history.
  await markDocumentSend(params.after.sendId, "sent");
  if (params.after.kind === "invoice") {
    const history = params.after.sendHistory;
    await Invoice.updateOne(scopedFilter(params.tenant, "userId", { _id: new mongoose.Types.ObjectId(params.after.invoiceId) }), {
      $set: { sentAt },
      $push: { sendHistory: { sentAt, sentBy: history.sentBy ? new mongoose.Types.ObjectId(history.sentBy) : null, to: history.to, cc: history.cc } },
    });
    return;
  }
  if (params.after.markSent) await updateQuoteStatusById(params.tenant, params.after.quoteId, { to: "sent" });
  await createActivityLog(params.userId, {
    action: "quote_sent",
    entityType: "quote",
    entityName: params.record.number,
    entityId: params.after.quoteId,
    metadata: { sentTo: params.after.activity.sentTo, quoteEmailSent: true, signLinkGenerated: true, signatureTokenExpiry: params.after.activity.signatureTokenExpiry },
  });
}

export async function processDocumentDelivery(data: DocumentDeliveryJobData, options: { finalAttempt?: boolean } = {}): Promise<{ bytes: number }> {
  try {
    const pdfBuffer = await renderPdfSpec(data.pdf, { companyId: data.companyId, ...data.record });
    await sendDeliveryEmail(data.email, pdfBuffer);
    const tenant = await loadTenantScope(data.companyId);
    await recordDelivery({ tenant, companyId: data.companyId, userId: data.userId, record: data.record, after: data.after });
    return { bytes: pdfBuffer.length };
  } catch (error) {
    if (options.finalAttempt) await markDocumentSend(data.after.sendId, "failed", error instanceof Error ? error.message : null).catch(() => undefined);
    console.error(`[document-delivery] ${options.finalAttempt ? "FAILED (last attempt)" : "failed, will retry"}`, {
      record: data.record,
      companyId: data.companyId,
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
}
