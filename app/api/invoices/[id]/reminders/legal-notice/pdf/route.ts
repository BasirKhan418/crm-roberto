import mongoose from 'mongoose';
import { NextRequest, NextResponse } from 'next/server';

import ConnectDb from '@/db/connectDb';
import CompanyProfile from '@/db/models/CompanyProfile';
import { resolveCompanyOwnerUserId } from '@/db/repository/company-owner';
import Invoice from '@/db/models/Invoice';
import Payment from '@/db/models/Payment';
import ReminderSettings from '@/db/models/ReminderSettings';
import { formatInvoiceDisplayNumber } from '@/lib/i18n/messages';
import {
  resolveReminderLocalePreference,
  renderLegalNoticePdfForReminder,
  type CompanyProfileForReminder,
  type InvoiceForPdf,
} from '@/lib/reminders/formal-notice';
import { authorizeCompanyRoute } from '@/lib/company-route-access';
import { scopedFilter } from '@/lib/tenant';
import { createI18nKey } from "@/lib/i18n/messages";
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";

interface RouteParams {
  params: Promise<{ id: string }>;
}

type InvoiceForLegalNotice = {
  _id: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
  invoiceNumber: string;
  quoteNumber?: string | null;
  date?: Date | null;
  dueDate?: Date | null;
  status?: 'unpaid' | 'partial_paid' | 'paid' | 'overdue';
  lineItems?: Array<{
    name: string;
    quantity: number;
    baseUnitPriceExcludingTax: number;
    discountPercentage: number;
    discountAmountExcludingTax: number;
    vatRate: number;
    totalExcludingTax: number;
  }>;
  totalExcludingTax?: number | null;
  totalVat?: number | null;
  totalIncludingTax?: number | null;
  depositPercentage?: number | null;
  notes?: string | null;
  clientSnapshot?: {
    fullName?: string | null;
    companyName?: string | null;
    email?: string | null;
    phone?: string | null;
    address?: string | null;
    addressDetails?: {
      streetNumber?: string | null;
      streetName?: string | null;
      postalCode?: string | null;
      city?: string | null;
      country?: string | null;
    } | null;
  } | null;
  reminderState?: {
    level?: number | null;
    lateFeeAmount?: number | null;
    formalNoticeSentAt?: Date | null;
  } | null;
};

export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const access = await authorizeCompanyRoute({ moduleKey: 'invoices', action: 'view' });
    if (!access.success) {
      return access.response;
    }
    const { user } = access;
    const ownerUserId = await resolveCompanyOwnerUserId({ userId: user.id, companyId: user.companyId });

    const { id } = await params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.invoiceNotFound") }, { status: 404 });
    }

    await ConnectDb();

    const invoice = await Invoice.findOne(scopedFilter(access.tenant, 'userId', { _id: id }))
      .select('_id userId invoiceNumber quoteNumber date dueDate status lineItems totalExcludingTax totalVat totalIncludingTax depositPercentage notes clientSnapshot reminderState')
      .lean<InvoiceForLegalNotice | null>();

    if (!invoice) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.invoiceNotFound") }, { status: 404 });
    }

    const [settingsDoc, companyProfile, totals] = await Promise.all([
      ReminderSettings.findOne(scopedFilter(access.tenant, 'userId', { userId: ownerUserId })).lean<{
        legalNotice?: { delayDays?: 8 | 15; includeInterestClause?: boolean; customFooter?: string | null };
      } | null>(),
      CompanyProfile.findOne(scopedFilter(access.tenant, 'user', { user: ownerUserId }))
        .select('companyName ownerName locale address streetNumber streetName postalCode city country phone businessEmail vatNumber rcsNumber businessAuthorizationNumber matriculeNumber iban bankName legalIdentifier logoUrl')
        .lean<CompanyProfileForReminder | null>(),
      Payment.aggregate<{ _id: null; totalPaid: number }>([
        { $match: scopedFilter(access.tenant, 'userId', { invoiceId: invoice._id, status: 'succeeded' }) },
        { $group: { _id: null, totalPaid: { $sum: '$amount' } } },
      ]),
    ]);

    const rawLocale = request.nextUrl.searchParams.get('locale');
    const locale = resolveReminderLocalePreference(rawLocale, user.locale, companyProfile?.locale);
    const totalPaid = Math.max(0, Math.round(totals[0]?.totalPaid ?? 0));
    const remainingAmount = Math.max(0, Math.round(invoice.totalIncludingTax ?? 0) - totalPaid);
    const lateFeeAmount = Math.max(0, Math.round(invoice.reminderState?.lateFeeAmount ?? 0));

    // Formal notice PDF is always available; the UI surfaces a warning when the invoice is not
    // yet overdue but the action is never blocked (parity with reminders 1–3).
    const legalNoticeSettings = settingsDoc?.legalNotice;
    const delayDays = legalNoticeSettings?.delayDays === 15 ? 15 : 8;
    const includeInterestClause = legalNoticeSettings?.includeInterestClause !== false;
    const customFooter = legalNoticeSettings?.customFooter ?? null;

    const legalNoticeDate = invoice.reminderState?.formalNoticeSentAt ?? new Date();

    const { pdfBuffer } = await renderLegalNoticePdfForReminder({
      invoice: {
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
      } satisfies InvoiceForPdf,
      companyProfile,
      locale,
      remainingAmountCents: remainingAmount,
      lateFeeAmountCents: lateFeeAmount,
      legalNoticeDate,
      delayDays,
      includeInterestClause,
      customFooter,
    });

    const displayInvoiceNumber = formatInvoiceDisplayNumber(locale, invoice.invoiceNumber);

    return new NextResponse(new Uint8Array(pdfBuffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${locale === 'fr' ? 'mise-en-demeure' : 'formal-notice'}-${displayInvoiceNumber}.pdf"`,
      },
    });
  } catch (error) {
    return NextResponse.json({ success: false, message: unexpectedErrorMessage(error, "Error generating legal notice PDF") }, { status: 500 });
  }
}
