/**
 * Client report 18 Dec 2026 (I14): data loading shared by the reminder preview and the reminder send (server-only).
 * Both routes call `prepareManualReminder`, which ends in `renderReminder` (lib/reminders/render.ts): one code path,
 * so the preview cannot differ from the e-mail.
 */
import mongoose from 'mongoose';

import ConnectDb from '@/db/connectDb';
import Company from '@/db/models/Company';
import CompanyProfile from '@/db/models/CompanyProfile';
import Invoice from '@/db/models/Invoice';
import Payment from '@/db/models/Payment';
import ReminderSettings from '@/db/models/ReminderSettings';
import type { InvoiceRetention } from '@/lib/construction/retention';
import { createI18nKey } from '@/lib/i18n/messages';
import { INVOICE_RECIPIENT_FIELDS, type InvoiceRecipientSource } from '@/lib/invoices/recipient';
import { normalizeOffsets, type LateFeeConfig, type ReminderLevel } from '@/lib/reminders/core';
import { resolveReminderLocalePreference, type CompanyProfileForReminder } from '@/lib/reminders/formal-notice';
import { renderReminder, type RenderedReminder } from '@/lib/reminders/render';
import { normalizeReminderTemplates } from '@/lib/reminders/templates';
import { scopedFilter, type TenantScope } from '@/lib/tenant';
import { buildInvoicePayUrl, generatePaymentToken, generateTokenExpiry, isTokenExpired } from '@/lib/tokens';

export const REMINDER_COMPANY_PROFILE_FIELDS =
  'companyName ownerName locale address streetNumber streetName postalCode city country phone businessEmail vatNumber rcsNumber businessAuthorizationNumber matriculeNumber iban bankName legalIdentifier logoUrl';

export type InvoiceForReminder = {
  retention?: InvoiceRetention | null;
  _id: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
  companyId?: mongoose.Types.ObjectId | null;
  invoiceNumber: string;
  invoiceKind?: string | null;
  date?: Date | null;
  dueDate?: Date | null;
  status: 'draft' | 'unpaid' | 'partial_paid' | 'paid' | 'overdue';
  totalIncludingTax?: number | null;
  totalExcludingTax?: number | null;
  totalVat?: number | null;
  creditedAmountExclTax?: number | null;
  creditedAmountInclTax?: number | null;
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
  reminderState?: { level?: number | null } | null;
};

type NameSource = { companyName?: string | null; ownerName?: string | null } | null | undefined;

/**
 * Name of the company in a reminder (signature, sender, PDF): company profile, then the company record, then the
 * owner's name. Never a placeholder such as "-" or "CRM".
 */
export async function resolveReminderCompanyName(profile: NameSource, companyId?: mongoose.Types.ObjectId | string | null): Promise<string> {
  const fromProfile = profile?.companyName?.trim();
  if (fromProfile) return fromProfile;
  if (companyId && mongoose.Types.ObjectId.isValid(String(companyId))) {
    const company = await Company.findById(companyId).select('name').lean<{ name?: string | null } | null>();
    const fromCompany = company?.name?.trim();
    if (fromCompany) return fromCompany;
  }
  return profile?.ownerName?.trim() || '';
}

/**
 * The invoice's public payment page (/pay/<token>). The page works with or without online payment (bank details),
 * so every reminder carries the link. The token is created or renewed when missing or expired. '' only when the app
 * URL is unknown.
 */
export async function ensureInvoicePaymentLink(params: {
  invoice: { _id: mongoose.Types.ObjectId; paymentToken?: string | null; paymentTokenExpiry?: Date | null };
  filter: Record<string, unknown>;
  appUrl: string;
}): Promise<string> {
  const appUrl = params.appUrl.trim().replace(/\/+$/, '');
  if (!appUrl) return '';
  let token = typeof params.invoice.paymentToken === 'string' ? params.invoice.paymentToken.trim() : '';
  if (!token || isTokenExpired(params.invoice.paymentTokenExpiry ?? null)) {
    token = generatePaymentToken();
    const paymentTokenExpiry = generateTokenExpiry(30);
    await Invoice.updateOne(params.filter, { $set: { paymentToken: token, paymentTokenExpiry } });
    params.invoice.paymentToken = token;
    params.invoice.paymentTokenExpiry = paymentTokenExpiry;
  }
  return buildInvoicePayUrl(token, appUrl);
}

type ReminderSettingsShape = Record<string, unknown> & {
  templates: ReturnType<typeof normalizeReminderTemplates>['templates'];
  lateFee?: LateFeeConfig;
  offsets?: { soft?: number; medium?: number; firm?: number; formalNotice?: number };
  legalNotice?: { delayDays?: 8 | 15; includeInterestClause?: boolean; customFooter?: string | null };
};

export type PreparedReminder =
  | { ok: false; status: number; body: Record<string, unknown> }
  | {
      ok: true;
      invoice: InvoiceForReminder & InvoiceRecipientSource;
      settings: ReminderSettingsShape;
      offsets: ReturnType<typeof normalizeOffsets>;
      companyProfile: CompanyProfileForReminder | null;
      companyName: string;
      locale: 'en' | 'fr';
      totalPaid: number;
      rendered: RenderedReminder;
    };

export async function prepareManualReminder(params: {
  tenant: TenantScope;
  companyId?: mongoose.Types.ObjectId | string | null;
  ownerUserId: string;
  userLocale?: string | null;
  invoiceId: string;
  level: ReminderLevel;
  locale?: 'en' | 'fr';
  subject?: string | null;
  body?: string | null;
  appUrl: string;
  now?: Date;
}): Promise<PreparedReminder> {
  await ConnectDb();
  const notFound = { ok: false as const, status: 404, body: { success: false, message: createI18nKey('serverMessages.invoiceNotFound') } };
  if (!mongoose.Types.ObjectId.isValid(params.invoiceId)) return notFound;

  const invoiceFilter = scopedFilter(params.tenant, 'userId', { _id: params.invoiceId });
  const invoice = await Invoice.findOne(invoiceFilter)
    .select(`_id userId invoiceNumber quoteNumber date dueDate status lineItems totalExcludingTax totalVat totalIncludingTax retention invoiceKind creditedAmountExclTax creditedAmountInclTax depositPercentage notes clientSnapshot paymentToken paymentTokenExpiry reminderState companyId customFields ${INVOICE_RECIPIENT_FIELDS}`)
    .lean<(InvoiceForReminder & InvoiceRecipientSource) | null>();
  if (!invoice) return notFound;

  // Client report 17 Dec 2026 (I8): nothing is chased on a draft (not issued).
  if (invoice.status === 'draft') {
    return { ok: false, status: 409, body: { success: false, code: 'invoice_draft', message: createI18nKey('invoices.draft.notIssued') } };
  }
  if (invoice.invoiceKind === 'credit_note') {
    return { ok: false, status: 400, body: { success: false, message: createI18nKey('serverMessages.invoiceIsAlreadyPaid') } };
  }
  if (invoice.status === 'paid') {
    return { ok: false, status: 400, body: { success: false, message: createI18nKey('serverMessages.invoiceIsAlreadyPaid') } };
  }

  const settingsDoc = await ReminderSettings.findOne(scopedFilter(params.tenant, 'userId', { userId: params.ownerUserId })).lean<Record<string, unknown> | null>();
  const rawSettings = settingsDoc ?? (new ReminderSettings({ userId: params.ownerUserId }).toObject() as Record<string, unknown>);
  const settings = {
    ...rawSettings,
    templates: normalizeReminderTemplates(rawSettings.templates as Parameters<typeof normalizeReminderTemplates>[0]).templates,
  } as ReminderSettingsShape;

  const storedProfile = await CompanyProfile.findOne(scopedFilter(params.tenant, 'user', { user: params.ownerUserId }))
    .select(REMINDER_COMPANY_PROFILE_FIELDS)
    .lean<CompanyProfileForReminder | null>();
  const companyName = await resolveReminderCompanyName(storedProfile, params.companyId ?? invoice.companyId ?? null);
  // The attached PDFs print the same name as the e-mail.
  const companyProfile: CompanyProfileForReminder | null =
    storedProfile || companyName ? { ...(storedProfile ?? {}), companyName: storedProfile?.companyName?.trim() || companyName } : null;
  const locale = params.locale ?? resolveReminderLocalePreference(params.userLocale, companyProfile?.locale);

  const totals = await Payment.aggregate<{ _id: null; totalPaid: number }>([
    { $match: { invoiceId: invoice._id, status: 'succeeded' } },
    { $group: { _id: null, totalPaid: { $sum: '$amount' } } },
  ]);
  const totalPaid = Math.max(0, Math.round(totals[0]?.totalPaid ?? 0));

  const paymentLink = await ensureInvoicePaymentLink({ invoice, filter: invoiceFilter, appUrl: params.appUrl });

  const rendered = renderReminder({
    invoice,
    level: params.level,
    locale,
    templates: settings.templates,
    lateFee: settings.lateFee,
    legalNoticeDelayDays: settings.legalNotice?.delayDays ?? 8,
    companyProfile,
    companyName,
    paidCents: totalPaid,
    paymentLink,
    subjectOverride: params.subject,
    bodyOverride: params.body,
    now: params.now,
  });

  return { ok: true, invoice, settings, offsets: normalizeOffsets(settings.offsets), companyProfile, companyName, locale, totalPaid, rendered };
}
