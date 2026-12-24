/**
 * Client report 18 Dec 2026 (I14): the manual send of a payment reminder (server-only), used by
 * POST /api/invoices/[id]/reminders/send and by the dashboard quick action "Envoyer rappel". The text comes from
 * prepareManualReminder → renderReminder, the function the preview of the dialog uses.
 */
import dayjs from 'dayjs';
import mongoose from 'mongoose';

import Invoice from '@/db/models/Invoice';
import Payment from '@/db/models/Payment';
import ReminderLog from '@/db/models/ReminderLog';
import { createActivityLog } from '@/db/repository/activity';
import { sendFormalNotice, sendInvoiceReminder } from '@/lib/email';
import { createI18nKey } from '@/lib/i18n/messages';
import { unexpectedErrorMessage } from '@/lib/i18n/server-messages';
import { resolveInvoiceRecipients } from '@/lib/invoices/recipient';
import { markDocumentSend, prepareDocumentSend } from '@/db/repository/document-send';
import { buildBodyPreview, computeNextScheduledAt, type ReminderLevel } from '@/lib/reminders/core';
import {
  renderInvoicePdfForReminder,
  renderLegalNoticePdfForReminder,
  type InvoiceForPdf,
  type PaymentHistoryItem,
} from '@/lib/reminders/formal-notice';
import { prepareManualReminder, type InvoiceForReminder } from '@/lib/reminders/prepare';
import { scopedFilter, type TenantScope } from '@/lib/tenant';

const DEFAULT_REMINDER_STATE = {
  level: 0,
  lastSentAt: null,
  nextScheduledAt: null,
  isPaused: false,
  lateFeeAmount: 0,
  formalNoticeSentAt: null,
  formalNoticeDeadline: null,
};

async function loadPaymentHistory(invoiceId: mongoose.Types.ObjectId, userId: string): Promise<PaymentHistoryItem[]> {
  const payments = await Payment.find({ invoiceId, userId, status: 'succeeded' })
    .sort({ paidAt: -1, createdAt: -1 })
    .select('amount method type paidAt createdAt')
    .lean<Array<{ amount: number; method: string; type: 'deposit' | 'full' | 'remaining_balance'; paidAt?: Date | null; createdAt?: Date | null }>>();

  return payments.map((item) => ({
    amount: item.amount,
    method: item.method,
    type: item.type,
    paidAt: item.paidAt ?? null,
    createdAt: item.createdAt ?? null,
  }));
}

function toInvoicePdfInput(invoice: InvoiceForReminder): InvoiceForPdf {
  return {
    _id: invoice._id,
    invoiceNumber: invoice.invoiceNumber,
    quoteNumber: invoice.quoteNumber ?? null,
    date: invoice.date ?? null,
    dueDate: invoice.dueDate ?? null,
    status: invoice.status as InvoiceForPdf['status'],
    lineItems: invoice.lineItems ?? [],
    totalExcludingTax: Math.max(0, Math.round(invoice.totalExcludingTax ?? 0)),
    totalVat: Math.max(0, Math.round(invoice.totalVat ?? 0)),
    totalIncludingTax: Math.max(0, Math.round(invoice.totalIncludingTax ?? 0)),
    depositPercentage: invoice.depositPercentage ?? 100,
    notes: invoice.notes ?? null,
    clientSnapshot: {
      fullName: invoice.clientSnapshot?.fullName || 'Client',
      companyName: invoice.clientSnapshot?.companyName ?? null,
      email: invoice.clientSnapshot?.email ?? null,
      phone: invoice.clientSnapshot?.phone ?? null,
      address: invoice.clientSnapshot?.address ?? null,
      addressDetails: invoice.clientSnapshot?.addressDetails ?? null,
    },
  };
}

export interface ManualReminderInput {
  level: ReminderLevel;
  subject?: string | null;
  body?: string | null;
  locale?: 'en' | 'fr';
  email?: string | null;
  /** Copies chosen in the window (client report 24 Dec 2026 P2-09). */
  cc?: string[] | null;
}

export async function sendManualReminder(params: {
  tenant: TenantScope;
  companyId?: mongoose.Types.ObjectId | string | null;
  actorUserId: string;
  ownerUserId: string;
  userLocale?: string | null;
  invoiceId: string;
  input: ManualReminderInput;
  appUrl: string;
}): Promise<{ status: number; body: Record<string, unknown> }> {
  const level = params.input.level;
  const now = new Date();
  // Client report 18 Dec 2026 (I14): the e-mail is rendered by the same function as the preview of the dialog
  // (lib/reminders/prepare.ts → renderReminder), so what the client receives is what the user saw.
  const prepared = await prepareManualReminder({
    tenant: params.tenant,
    companyId: params.companyId,
    ownerUserId: params.ownerUserId,
    userLocale: params.userLocale,
    invoiceId: params.invoiceId,
    level,
    locale: params.input.locale,
    subject: params.input.subject,
    body: params.input.body,
    appUrl: params.appUrl,
    now,
  });
  if (!prepared.ok) {
    return { status: prepared.status, body: prepared.body };
  }
  const { invoice, settings, offsets, companyProfile, companyName, locale, rendered } = prepared;
  const remainingAmount = rendered.remainingAmountCents;
  const lateFeeAmount = rendered.lateFeeAmountCents;
  const subject = rendered.subject;
  const renderedBody = rendered.body;

  await Invoice.updateOne(
    {
      _id: invoice._id,
      userId: invoice.userId,
      $or: [{ reminderState: null }, { reminderState: { $exists: false } }],
    },
    { $set: { reminderState: DEFAULT_REMINDER_STATE } }
  );

  // Client report B2: same recipient as the invoice send (or the client's current e-mail), not only the frozen snapshot.
  // Client spec 21 Dec 2026 §1.3 (G3): the reminder goes back to the same main recipient and copies.
  const reminderRecipients = await resolveInvoiceRecipients(invoice, params.input.email, params.input.cc);
  const recipientEmail = reminderRecipients.to;
  if (!recipientEmail) {
    return { status: 400, body: { success: false, code: 'recipient_email_required', message: createI18nKey("serverMessages.clientEmailIsRequiredToSendReminder") } };
  }

  const invoicePdfInput = toInvoicePdfInput(invoice);
  const paymentHistory = await loadPaymentHistory(invoice._id, String(invoice.userId));
  const invoicePdfBuffer = await renderInvoicePdfForReminder({
    invoice: invoicePdfInput,
    companyProfile,
    locale,
    paymentUrl: rendered.paymentLink || null,
    lateFeeAmountCents: lateFeeAmount,
    payments: paymentHistory,
  });

  let log;

  if (level === 4) {
    // Formal notice is always available; the UI shows a warning when the invoice is not yet
    // overdue, but users retain full control (consistent with reminders 1–3).
    const legalNoticeSettings = settings.legalNotice;
    const delayDays = rendered.legalNoticeDelayDays;
    const includeInterestClause = legalNoticeSettings?.includeInterestClause !== false;
    const customFooter = legalNoticeSettings?.customFooter ?? null;
    const legalDeadline = rendered.legalDeadline ?? now;

    const legalNoticeResult = await renderLegalNoticePdfForReminder({
      invoice: invoicePdfInput,
      companyProfile,
      locale,
      remainingAmountCents: remainingAmount,
      lateFeeAmountCents: lateFeeAmount,
      legalNoticeDate: now,
      delayDays,
      includeInterestClause,
      customFooter,
    });

    const reminderSend = await prepareReminderSend(invoice, reminderRecipients, subject, params.actorUserId);
    try {
      await sendFormalNotice({
        to: recipientEmail,
        cc: reminderRecipients.cc,
        pixelUrls: reminderSend?.pixelUrls,
        clientName: invoice.clientSnapshot?.fullName || 'Client',
        companyName,
        logoUrl: companyProfile?.logoUrl ?? null,
        invoiceNumber: invoice.invoiceNumber,
        subject,
        htmlBody: renderedBody,
        pdfBuffer: invoicePdfBuffer,
        legalNoticePdfBuffer: legalNoticeResult.pdfBuffer,
        locale,
      });
    } catch (sendError) {
      await markDocumentSend(reminderSend?.sendId, 'failed', String(sendError));
      await ReminderLog.create({
        userId: invoice.userId,
        invoiceId: invoice._id,
        level: 4,
        channel: 'email',
        status: 'failed',
        skippedReason: null,
        subject,
        bodyPreview: buildBodyPreview(renderedBody),
        recipientEmail,
        lateFeeAmount,
        error: String(sendError).slice(0, 500),
        sentAt: now,
        pdfAttached: false,
      });

      await createActivityLog(params.actorUserId, {
        action: 'invoice_reminder_failed',
        entityType: 'invoice',
        entityName: invoice.invoiceNumber,
        entityId: String(invoice._id),
        metadata: { level: 4, channel: 'email', recipientEmail, error: String(sendError).slice(0, 500) },
      });

      return { status: 500, body: { success: false, message: unexpectedErrorMessage(sendError, "Error sending formal notice") } };
    }

    await Invoice.updateOne(
      scopedFilter(params.tenant, 'userId', { _id: invoice._id }),
      {
        $set: {
          'reminderState.level': 4,
          'reminderState.lastSentAt': now,
          'reminderState.nextScheduledAt': null,
          'reminderState.isPaused': false,
          'reminderState.lateFeeAmount': lateFeeAmount,
          'reminderState.formalNoticeSentAt': now,
          'reminderState.formalNoticeDeadline': legalDeadline,
        },
      }
    );

    log = await ReminderLog.create({
      userId: invoice.userId,
      invoiceId: invoice._id,
      level: 4,
      channel: 'email',
      status: 'sent',
      skippedReason: null,
      subject,
      bodyPreview: buildBodyPreview(renderedBody),
      recipientEmail,
      lateFeeAmount,
      error: null,
      sentAt: now,
      pdfAttached: true,
    });

    await createActivityLog(params.actorUserId, {
      action: 'invoice_formal_notice_sent',
      entityType: 'invoice',
      entityName: invoice.invoiceNumber,
      entityId: String(invoice._id),
      metadata: {
        deadline: legalDeadline.toISOString(),
        lateFeeAmount,
      },
    });
  } else {
    const reminderSend = await prepareReminderSend(invoice, reminderRecipients, subject, params.actorUserId);
    try {
      await sendInvoiceReminder({
        to: recipientEmail,
        cc: reminderRecipients.cc,
        pixelUrls: reminderSend?.pixelUrls,
        clientName: invoice.clientSnapshot?.fullName || 'Client',
        companyName,
        logoUrl: companyProfile?.logoUrl ?? null,
        invoiceNumber: invoice.invoiceNumber,
        subject,
        htmlBody: renderedBody,
        pdfBuffer: invoicePdfBuffer,
        locale,
      });
    } catch (sendError) {
      await markDocumentSend(reminderSend?.sendId, 'failed', String(sendError));
      await ReminderLog.create({
        userId: invoice.userId,
        invoiceId: invoice._id,
        level,
        channel: 'email',
        status: 'failed',
        skippedReason: null,
        subject,
        bodyPreview: buildBodyPreview(renderedBody),
        recipientEmail,
        lateFeeAmount,
        error: String(sendError).slice(0, 500),
        sentAt: now,
        pdfAttached: false,
      });

      await createActivityLog(params.actorUserId, {
        action: 'invoice_reminder_failed',
        entityType: 'invoice',
        entityName: invoice.invoiceNumber,
        entityId: String(invoice._id),
        metadata: { level, channel: 'email', recipientEmail, error: String(sendError).slice(0, 500) },
      });

      return { status: 500, body: { success: false, message: unexpectedErrorMessage(sendError, "Error sending reminder") } };
    }

    const nextScheduledAt = computeNextScheduledAt(invoice.dueDate, level, offsets);

    await Invoice.updateOne(
      scopedFilter(params.tenant, 'userId', { _id: invoice._id }),
      {
        $set: {
          'reminderState.level': level,
          'reminderState.lastSentAt': now,
          'reminderState.nextScheduledAt': nextScheduledAt,
          'reminderState.isPaused': false,
          'reminderState.lateFeeAmount': lateFeeAmount,
        },
      }
    );

    log = await ReminderLog.create({
      userId: invoice.userId,
      invoiceId: invoice._id,
      level,
      channel: 'email',
      status: 'sent',
      skippedReason: null,
      subject,
      bodyPreview: buildBodyPreview(renderedBody),
      recipientEmail,
      lateFeeAmount,
      error: null,
      sentAt: now,
      pdfAttached: true,
    });

    await createActivityLog(params.actorUserId, {
      action: 'invoice_reminder_sent',
      entityType: 'invoice',
      entityName: invoice.invoiceNumber,
      entityId: String(invoice._id),
      metadata: {
        level,
        channel: 'email',
        recipientEmail,
        lateFeeAmount,
        sentAt: dayjs(now).toISOString(),
      },
    });
  }

  return { status: 200, body: { success: true, log: log.toObject() } };
}

/** Client spec 21 Dec 2026 §1.3 (G3): the reminder in the invoice's send history (null when it cannot be recorded). */
async function prepareReminderSend(
  invoice: { _id: unknown; companyId?: unknown; invoiceNumber?: string | null },
  recipients: { to: string; cc: string[] },
  subject: string,
  actorUserId: string | null | undefined
) {
  if (!invoice.companyId) return null;
  try {
    const prepared = await prepareDocumentSend({
      companyId: String(invoice.companyId),
      docType: 'reminder',
      docId: String(invoice._id),
      docNumber: invoice.invoiceNumber ?? null,
      sentBy: actorUserId ?? null,
      subject,
      recipients: { to: recipients.to.toLowerCase(), cc: recipients.cc },
    });
    // Marked sent at once: a failure below marks it failed.
    await markDocumentSend(prepared.sendId, 'sent');
    return prepared;
  } catch {
    return null;
  }
}
