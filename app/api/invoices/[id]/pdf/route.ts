import type { DocumentProps } from '@react-pdf/renderer';
import { renderToBuffer } from '@react-pdf/renderer';
import { NextRequest, NextResponse } from 'next/server';
import React from 'react';

import ConnectDb from '@/db/connectDb';
import Invoice from '@/db/models/Invoice';
import Payment from '@/db/models/Payment';
import { resolveCompanyOwnerUserId } from '@/db/repository/company-owner';
import { getCompanyProfileByUserId } from '@/db/repository/cprofile';
import { extractClientSnapshot } from '@/lib/address';
import { formatInvoiceDisplayNumber } from '@/lib/i18n/messages';
import { resolveLocaleFromValue } from '@/lib/i18n/locale';
import { InvoicePdfTemplate } from '@/lib/pdf/InvoicePdfTemplate';
import { buildInvoicePayUrl, isTokenExpired } from '@/lib/tokens';
import { authorizeCompanyRoute } from '@/lib/company-route-access';
import { scopedFilter } from '@/lib/tenant';
import { buildPdfExtras } from '@/lib/custom-fields/pdf-server';

export const runtime = 'nodejs';

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'invoices', action: 'view' });
    if (!auth.success) return auth.response;

    const rawLocale = request.nextUrl.searchParams.get('locale');
    const locale = resolveLocaleFromValue(rawLocale, resolveLocaleFromValue(auth.user.locale, 'fr'));

    const { id } = await params;

    await ConnectDb();

    const invoice = await Invoice.findOne(scopedFilter(auth.tenant, 'userId', { _id: id }))
      .select(
        '_id userId invoiceNumber quoteNumber date dueDate status lineItems totalExcludingTax totalVat totalIncludingTax depositPercentage notes paymentToken paymentTokenExpiry clientSnapshot customFields'
      )
      .lean();

    if (!invoice) {
      return NextResponse.json({ success: false, message: 'Invoice not found' }, { status: 404 });
    }

    const invoiceOwnerId = String(invoice.userId);
    const companyResult = await getCompanyProfileByUserId(auth.tenant, await resolveCompanyOwnerUserId({ userId: invoiceOwnerId, companyId: auth.companyId }));
    const profile = companyResult.success
      ? (companyResult.profile as {
          companyName?: string | null;
          ownerName?: string | null;
          address?: string | null;
          streetNumber?: string | null;
          streetName?: string | null;
          postalCode?: string | null;
          city?: string | null;
          country?: string | null;
          phone?: string | null;
          businessEmail?: string | null;
          vatNumber?: string | null;
          rcsNumber?: string | null;
          businessAuthorizationNumber?: string | null;
          matriculeNumber?: string | null;
          iban?: string | null;
          bankName?: string | null;
          legalIdentifier?: string | null;
          logoUrl?: string | null;
        })
      : null;

    const appUrl = process.env.NEXT_PUBLIC_APP_URL || request.nextUrl.origin;
    const paymentUrl =
      typeof invoice.paymentToken === 'string' && invoice.paymentToken && !isTokenExpired(invoice.paymentTokenExpiry ?? null)
        ? buildInvoicePayUrl(invoice.paymentToken, appUrl)
        : null;

    const computedLineItems = invoice.lineItems.map((item) => ({
      name: item.name,
      quantity: item.quantity,
      baseUnitPriceExcludingTax: item.baseUnitPriceExcludingTax,
      discountPercentage: item.discountPercentage,
      discountAmountExcludingTax: item.discountAmountExcludingTax,
      vatRate: item.vatRate,
      totalExcludingTax: item.totalExcludingTax,
      lineType: item.lineType ?? null,
    }));
    const depositPercentage = typeof invoice.depositPercentage === 'number' ? invoice.depositPercentage : 100;

    const totalExcludingTaxBeforeDiscount = computedLineItems.reduce(
      (sum, item) => sum + item.baseUnitPriceExcludingTax * item.quantity,
      0
    );
    const totalDiscountExcludingTax = computedLineItems.reduce(
      (sum, item) => sum + item.discountAmountExcludingTax,
      0
    );

    const payments = await Payment.find(
      scopedFilter(auth.tenant, 'userId', {
        invoiceId: invoice._id,
        status: 'succeeded',
      })
    )
      .sort({ paidAt: -1, createdAt: -1 })
      .select('amount method type paidAt createdAt')
      .lean();

    const pdfExtras = await buildPdfExtras({
      companyId: auth.companyId,
      entity: 'invoice',
      customFields: (invoice as { customFields?: Record<string, unknown> | null }).customFields,
      locale,
    });

    const invoicePdf = React.createElement(InvoicePdfTemplate, {
      invoice: {
        ...pdfExtras,
        status: invoice.status,
        invoiceNumber: invoice.invoiceNumber,
        quoteNumber: invoice.quoteNumber ?? null,
        date: invoice.date,
        dueDate: invoice.dueDate ?? null,
        clientSnapshot: extractClientSnapshot(invoice.clientSnapshot),
        lineItems: computedLineItems,
        totalExcludingTaxBeforeDiscount,
        totalDiscountExcludingTax,
        totalExcludingTax: invoice.totalExcludingTax,
        totalVat: invoice.totalVat,
        totalIncludingTax: invoice.totalIncludingTax,
        depositPercentage,
        notes: invoice.notes ?? null,
        payments: payments.map((payment) => ({
          amount: payment.amount,
          method: payment.method,
          type: payment.type,
          paidAt: payment.paidAt ?? null,
          createdAt: payment.createdAt ?? null,
        })),
      },
      company: profile
        ? {
            companyName: profile.companyName ?? profile.ownerName ?? 'CRM',
            ownerName: profile.ownerName ?? null,
            address: profile.address ?? null,
            streetNumber: profile.streetNumber ?? null,
            streetName: profile.streetName ?? null,
            postalCode: profile.postalCode ?? null,
            city: profile.city ?? null,
            country: profile.country ?? null,
            phone: profile.phone ?? null,
            businessEmail: profile.businessEmail ?? null,
            vatNumber: profile.vatNumber ?? null,
            rcsNumber: profile.rcsNumber ?? null,
            businessAuthorizationNumber: profile.businessAuthorizationNumber ?? null,
            matriculeNumber: profile.matriculeNumber ?? null,
            iban: profile.iban ?? null,
            bankName: profile.bankName ?? null,
            legalIdentifier: profile.legalIdentifier ?? null,
            logoUrl: profile.logoUrl ?? null,
          }
        : null,
      paymentUrl,
      locale,
    }) as unknown as React.ReactElement<DocumentProps>;

    const pdfBuffer = await renderToBuffer(invoicePdf);
    const attachmentFilename = `${formatInvoiceDisplayNumber(locale, invoice.invoiceNumber)}.pdf`;

    return new NextResponse(new Uint8Array(pdfBuffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${attachmentFilename}"`,
      },
    });
  } catch (error) {
    return NextResponse.json({ success: false, message: `Error generating invoice PDF: ${String(error)}` }, { status: 500 });
  }
}
