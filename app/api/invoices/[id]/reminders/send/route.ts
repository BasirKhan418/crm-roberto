import dayjs from 'dayjs';
import mongoose from 'mongoose';
import { NextRequest, NextResponse } from 'next/server';

import ConnectDb from '@/db/connectDb';
import CompanyProfile from '@/db/models/CompanyProfile';
import { resolveCompanyOwnerUserId } from '@/db/repository/company-owner';
import Invoice from '@/db/models/Invoice';
import Payment from '@/db/models/Payment';
import ReminderLog from '@/db/models/ReminderLog';
import ReminderSettings from '@/db/models/ReminderSettings';
import StripeConnect from '@/db/models/StripeConnect';
import { createActivityLog } from '@/db/repository/activity';
import { sendFormalNotice, sendInvoiceReminder } from '@/lib/email';
import {
  buildBodyPreview,
  buildFallbackReminderSubject,
  computeLateFeeAmountCents,
  computeNextScheduledAt,
  getReminderLevelKey,
  mergeLateFeeIntoVariables,
  normalizeOffsets,
  type LateFeeConfig,
  type ReminderLevel,
} from '@/lib/reminders/core';
import {
  computeLegalDeadline,
  resolveReminderLocalePreference,
  renderInvoicePdfForReminder,
  renderLegalNoticePdfForReminder,
  type CompanyProfileForReminder,
  type InvoiceForPdf,
  type PaymentHistoryItem,
} from '@/lib/reminders/formal-notice';
import { buildReminderVars, ensureReminderBodyHasPaymentLink, substituteVariables } from '@/lib/reminders/substitute-variables';
import { normalizeReminderTemplates } from '@/lib/reminders/templates';
import { buildInvoicePayUrl, generatePaymentToken, generateTokenExpiry, isTokenExpired } from '@/lib/tokens';
import { buildValidationError } from '@/utils/api/validation';
import { sendReminderBodySchema } from '@/validators/reminder-actions.schema';
import { authorizeCompanyRoute } from '@/lib/company-route-access';
import { scopedFilter } from '@/lib/tenant';
import { createI18nKey } from "@/lib/i18n/messages";
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";
import { recordTrialEmails, trialEmailPrecheck } from '@/db/repository/trial';
import { payableTotalOf, type InvoiceRetention } from '@/lib/construction/retention';
import { INVOICE_RECIPIENT_FIELDS, resolveInvoiceRecipientEmail, type InvoiceRecipientSource } from '@/lib/invoices/recipient';

interface RouteParams {
  params: Promise<{ id: string }>;
}

const DEFAULT_REMINDER_STATE = {
  level: 0,
  lastSentAt: null,
  nextScheduledAt: null,
  isPaused: false,
  lateFeeAmount: 0,
  formalNoticeSentAt: null,
  formalNoticeDeadline: null,
};

type InvoiceForReminder = {
  retention?: InvoiceRetention | null;
  _id: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
  invoiceNumber: string;
  date?: Date | null;
  dueDate?: Date | null;
  status: 'unpaid' | 'partial_paid' | 'paid' | 'overdue';
  totalIncludingTax?: number | null;
  totalExcludingTax?: number | null;
  totalVat?: number | null;
  quoteNumber?: string | null;
  depositPercentage?: number | null;
  notes?: string | null;
  lineItems?: Array<{
    name: string;
    quantity: number;
    baseUnitPriceExcludingTax: number;
    discountPercentage: number;
    discountAmountExcludingTax: number;
    vatRate: number;
    totalExcludingTax: number;
  }>;
  clientSnapshot?: {
    fullName?: string | null;
    email?: string | null;
    phone?: string | null;
    companyName?: string | null;
    address?: string | null;
    addressDetails?: {
      streetNumber?: string | null;
      streetName?: string | null;
      postalCode?: string | null;
      city?: string | null;
      country?: string | null;
    } | null;
  } | null;
  paymentToken?: string | null;
  paymentTokenExpiry?: Date | null;
  reminderState?: {
    level?: number | null;
  } | null;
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
    status: invoice.status,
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

export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const access = await authorizeCompanyRoute({ moduleKey: 'invoices', action: 'manage' });
    if (!access.success) {
      return access.response;
    }
    const { user } = access;
    const trialLimited = await trialEmailPrecheck(access.companyId);
    if (trialLimited) return trialLimited;
    const ownerUserId = await resolveCompanyOwnerUserId({ userId: user.id, companyId: user.companyId });

    const { id } = await params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.invoiceNotFound") }, { status: 404 });
    }

    const payload = await request.json();
    const parsed = sendReminderBodySchema.safeParse(payload);
    if (!parsed.success) {
      return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    }

    await ConnectDb();

    const invoice = await Invoice.findOne(scopedFilter(access.tenant, 'userId', { _id: id }))
      .select(`_id userId invoiceNumber quoteNumber date dueDate status lineItems totalExcludingTax totalVat totalIncludingTax retention invoiceKind creditedAmountExclTax creditedAmountInclTax totalExcludingTax depositPercentage notes clientSnapshot paymentToken paymentTokenExpiry reminderState companyId customFields ${INVOICE_RECIPIENT_FIELDS}`)
      .lean<(InvoiceForReminder & InvoiceRecipientSource) | null>();

    if (!invoice) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.invoiceNotFound") }, { status: 404 });
    }

    // Client report 17 Dec 2026 (I8): nothing is chased on a draft (not issued).
    if ((invoice as { status?: string }).status === 'draft') {
      return NextResponse.json({ success: false, code: 'invoice_draft', message: createI18nKey("invoices.draft.notIssued") }, { status: 409 });
    }

    await Invoice.updateOne(
      {
        _id: invoice._id,
        userId: invoice.userId,
        $or: [{ reminderState: null }, { reminderState: { $exists: false } }],
      },
      { $set: { reminderState: DEFAULT_REMINDER_STATE } }
    );

    if (invoice.status === 'paid') {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.invoiceIsAlreadyPaid") }, { status: 400 });
    }

    const settingsDoc = await ReminderSettings.findOne(scopedFilter(access.tenant, 'userId', { userId: ownerUserId })).lean<Record<string, unknown> | null>();
    const rawSettings = settingsDoc ?? (new ReminderSettings({ userId: ownerUserId }).toObject() as Record<string, unknown>);
    const settings = {
      ...rawSettings,
      templates: normalizeReminderTemplates(
        rawSettings.templates as Parameters<typeof normalizeReminderTemplates>[0]
      ).templates,
    };

    const companyProfile = await CompanyProfile.findOne(scopedFilter(access.tenant, 'user', { user: ownerUserId }))
      .select('companyName ownerName locale address streetNumber streetName postalCode city country phone businessEmail vatNumber rcsNumber businessAuthorizationNumber matriculeNumber iban bankName legalIdentifier logoUrl')
      .lean<CompanyProfileForReminder | null>();

    const locale = parsed.data.locale ?? resolveReminderLocalePreference(user.locale, companyProfile?.locale);
    const offsets = normalizeOffsets((settings as { offsets?: { soft?: number; medium?: number; firm?: number; formalNotice?: number } }).offsets);

    const level = parsed.data.level as ReminderLevel;
    const levelKey = getReminderLevelKey(level);

    const totals = await Payment.aggregate<{ _id: null; totalPaid: number }>([
      { $match: { invoiceId: invoice._id, status: 'succeeded' } },
      { $group: { _id: null, totalPaid: { $sum: '$amount' } } },
    ]);

    const totalPaid = Math.max(0, Math.round(totals[0]?.totalPaid ?? 0));
    // Test report C6: a retenue de garantie still withheld is not chased before it is released.
    const remainingAmount = Math.max(0, payableTotalOf(invoice) - totalPaid);

    const lateFeeAmount = computeLateFeeAmountCents(
      remainingAmount,
      level,
      (settings as { lateFee?: LateFeeConfig }).lateFee
    );

    const stripeConnect = await StripeConnect.findOne(scopedFilter(access.tenant, 'userId', { userId: ownerUserId }))
      .select('onboardingComplete chargesEnabled')
      .lean<{ onboardingComplete?: boolean; chargesEnabled?: boolean } | null>();
    const stripeConnected = Boolean(stripeConnect?.onboardingComplete && stripeConnect?.chargesEnabled);
    const appUrl = process.env.NEXT_PUBLIC_APP_URL || '';

    let paymentLink = '';
    if (stripeConnected && appUrl) {
      let paymentToken = typeof invoice.paymentToken === 'string' && invoice.paymentToken.trim() ? invoice.paymentToken.trim() : '';
      let paymentTokenExpiry = invoice.paymentTokenExpiry ?? null;

      if (!paymentToken || isTokenExpired(paymentTokenExpiry)) {
        paymentToken = generatePaymentToken();
        paymentTokenExpiry = generateTokenExpiry(30);
        await Invoice.updateOne(
          scopedFilter(access.tenant, 'userId', { _id: invoice._id }),
          { $set: { paymentToken, paymentTokenExpiry } }
        );
      }

      paymentLink = buildInvoicePayUrl(paymentToken, appUrl);
    }

    const vars = mergeLateFeeIntoVariables(
      {
        ...buildReminderVars(invoice, settings, companyProfile, locale, { paidCents: totalPaid }),
        paymentLink,
      },
      lateFeeAmount,
      locale
    );

    const template = (
      settings as {
        templates?: {
          en?: Record<'soft' | 'medium' | 'firm' | 'formalNotice', { subject: string; body: string }>;
          fr?: Record<'soft' | 'medium' | 'firm' | 'formalNotice', { subject: string; body: string }>;
        };
      }
    ).templates?.[locale]?.[levelKey];

    const subjectTemplate = parsed.data.subject?.trim()
      ? parsed.data.subject.trim()
      : template?.subject || buildFallbackReminderSubject(level, invoice.invoiceNumber, locale);

    const bodyTemplate = parsed.data.body?.trim()
      ? parsed.data.body.trim()
      : template?.body || '';

    // Client report B2: same recipient as the invoice send (or the client's current e-mail), not only the frozen snapshot.
    const recipientEmail = await resolveInvoiceRecipientEmail(invoice, parsed.data.email);
    if (!recipientEmail) {
      return NextResponse.json(
        { success: false, code: 'recipient_email_required', message: createI18nKey("serverMessages.clientEmailIsRequiredToSendReminder") },
        { status: 400 }
      );
    }

    const invoicePdfInput = toInvoicePdfInput(invoice);
    const paymentHistory = await loadPaymentHistory(invoice._id, String(invoice.userId));
    const invoicePdfBuffer = await renderInvoicePdfForReminder({
      invoice: invoicePdfInput,
      companyProfile,
      locale,
      paymentUrl: vars.paymentLink || null,
      lateFeeAmountCents: lateFeeAmount,
      payments: paymentHistory,
    });

    const now = new Date();
    let log;

    if (level === 4) {
      // Formal notice is always available; the UI shows a warning when the invoice is not yet
      // overdue, but users retain full control (consistent with reminders 1–3).
      const legalNoticeSettings = (settings as {
        legalNotice?: { delayDays?: 8 | 15; includeInterestClause?: boolean; customFooter?: string | null };
      }).legalNotice;

      const delayDays = legalNoticeSettings?.delayDays === 15 ? 15 : 8;
      const includeInterestClause = legalNoticeSettings?.includeInterestClause !== false;
      const customFooter = legalNoticeSettings?.customFooter ?? null;
      const legalDeadline = computeLegalDeadline(now, delayDays);

      const legalVars = {
        ...vars,
        legalDeadline: dayjs(legalDeadline).format('DD/MM/YYYY'),
      };

      const subject = substituteVariables(subjectTemplate, legalVars);
      const renderedBody = ensureReminderBodyHasPaymentLink({
        renderedBody: substituteVariables(bodyTemplate, legalVars),
        paymentLink: vars.paymentLink,
        locale,
      });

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

      try {
        await sendFormalNotice({
          to: recipientEmail,
          clientName: invoice.clientSnapshot?.fullName || 'Client',
          companyName: companyProfile?.companyName || companyProfile?.ownerName || 'CRM',
          logoUrl: companyProfile?.logoUrl ?? null,
          invoiceNumber: invoice.invoiceNumber,
          subject,
          htmlBody: renderedBody,
          pdfBuffer: invoicePdfBuffer,
          legalNoticePdfBuffer: legalNoticeResult.pdfBuffer,
          locale,
        });
      } catch (sendError) {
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

        await createActivityLog(user.id, {
          action: 'invoice_reminder_failed',
          entityType: 'invoice',
          entityName: invoice.invoiceNumber,
          entityId: String(invoice._id),
          metadata: { level: 4, channel: 'email', recipientEmail, error: String(sendError).slice(0, 500) },
        });

        return NextResponse.json({ success: false, message: unexpectedErrorMessage(sendError, "Error sending formal notice") }, { status: 500 });
      }

      await Invoice.updateOne(
        scopedFilter(access.tenant, 'userId', { _id: invoice._id }),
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

      await createActivityLog(user.id, {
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
      const subject = substituteVariables(subjectTemplate, vars);
      const renderedBody = ensureReminderBodyHasPaymentLink({
        renderedBody: substituteVariables(bodyTemplate, vars),
        paymentLink: vars.paymentLink,
        locale,
      });

      try {
        await sendInvoiceReminder({
          to: recipientEmail,
          clientName: invoice.clientSnapshot?.fullName || 'Client',
          companyName: companyProfile?.companyName || companyProfile?.ownerName || 'CRM',
          logoUrl: companyProfile?.logoUrl ?? null,
          invoiceNumber: invoice.invoiceNumber,
          subject,
          htmlBody: renderedBody,
          pdfBuffer: invoicePdfBuffer,
          locale,
        });
      } catch (sendError) {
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

        await createActivityLog(user.id, {
          action: 'invoice_reminder_failed',
          entityType: 'invoice',
          entityName: invoice.invoiceNumber,
          entityId: String(invoice._id),
          metadata: { level, channel: 'email', recipientEmail, error: String(sendError).slice(0, 500) },
        });

        return NextResponse.json({ success: false, message: unexpectedErrorMessage(sendError, "Error sending reminder") }, { status: 500 });
      }

      const nextScheduledAt = computeNextScheduledAt(invoice.dueDate, level, offsets);

      await Invoice.updateOne(
        scopedFilter(access.tenant, 'userId', { _id: invoice._id }),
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

      await createActivityLog(user.id, {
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

    await recordTrialEmails(access.companyId);
    return NextResponse.json({ success: true, log: log.toObject() });
  } catch (error) {
    return NextResponse.json({ success: false, message: unexpectedErrorMessage(error, "Error sending reminder") }, { status: 500 });
  }
}
