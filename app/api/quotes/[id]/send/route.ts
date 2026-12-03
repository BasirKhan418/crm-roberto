import { NextRequest, NextResponse } from 'next/server';

import { createStageTimer } from '@/lib/diagnostics/stage-timer';
import { renderToBuffer } from '@react-pdf/renderer';
import React from 'react';
import type { DocumentProps } from '@react-pdf/renderer';
import Quote from '@/db/models/Quote';
import { resolveCompanyOwnerUserId } from '@/db/repository/company-owner';
import { getCompanyProfileByUserId } from '@/db/repository/cprofile';
import { getQuoteById, updateQuoteStatusById } from '@/db/repository/quote';
import { createActivityLog } from '@/db/repository/activity';
import { authorizeCompanyRoute } from '@/lib/company-route-access';
import { previewSendEmailTemplate, resolveSendMessage } from '@/lib/company-settings/server';
import { scopedFilter } from '@/lib/tenant';
import { sendQuoteEmail } from '@/lib/email';
import { extractClientSnapshot } from '@/lib/address';
import { computeQuoteLine } from '@/lib/quote-calculations';
import { QuotePdfTemplate } from '@/lib/pdf/QuotePdfTemplate';
import { buildSignUrl, generateSignToken, generateTokenExpiry } from '@/lib/tokens';
import { buildPdfExtras } from '@/lib/custom-fields/pdf-server';

export const runtime = 'nodejs';

interface RouteParams {
  params: Promise<{ id: string }>;
}

/**
 * M02/F5: GET /api/quotes/[id]/send?locale=en|fr → the company's "quote send" email template rendered for
 * this quote, to prefill the send modal. {{link}} stays literal (the signing link only exists at send time).
 * Same authorization as POST. `subject` / `body` are null when the company has no template for that locale.
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'quotes', action: 'manage' });
    if (!auth.success) return auth.response;

    const locale: 'en' | 'fr' = request.nextUrl.searchParams.get('locale') === 'fr' ? 'fr' : 'en';
    const { id } = await params;
    const quote = /^[a-f0-9]{24}$/i.test(id) ? await getQuoteById(auth.tenant, id) : null;
    if (!quote) {
      return NextResponse.json({ success: false, message: 'Quote not found' }, { status: 404 });
    }

    const companyResult = await getCompanyProfileByUserId(auth.tenant, await resolveCompanyOwnerUserId({ userId: auth.user.id, companyId: auth.companyId }));
    const company = companyResult.success ? (companyResult.profile as { companyName?: string | null; ownerName?: string | null }) : null;
    const total = quote.lineItems
      .map((item) =>
        computeQuoteLine({
          kind: item.kind,
          quantity: item.quantity,
          unitPriceExcludingTax: item.unitPriceExcludingTax,
          baseUnitPriceExcludingTax: item.baseUnitPriceExcludingTax,
          discountPercentage: item.discountPercentage,
          vatRate: item.vatRate,
        })
      )
      .reduce((sum, line) => sum + line.totalIncludingTax, 0);
    const validUntil = new Date(new Date(quote.date).getTime() + (quote.validityDays ?? 30) * 24 * 60 * 60 * 1000);

    const preview = await previewSendEmailTemplate({
      companyId: auth.companyId,
      kind: 'quoteSend',
      locale,
      values: {
        clientName: quote.clientSnapshot.fullName,
        documentNumber: quote.quoteNumber,
        amount: new Intl.NumberFormat(locale === 'fr' ? 'fr-FR' : 'en-US', { style: 'currency', currency: 'EUR' }).format(total / 100),
        dueDate: new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB').format(validUntil),
        companyName: company?.companyName || company?.ownerName || '',
      },
    });
    return NextResponse.json({ success: true, subject: preview.subject, body: preview.body });
  } catch (error) {
    console.error('[GET /api/quotes/[id]/send]', error);
    return NextResponse.json({ success: false, message: 'Internal error' }, { status: 500 });
  }
}

export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    // KI-004 diagnostics: per-stage timings, logged only when a send is slow (> 3 s); never logs content.
    const timer = createStageTimer();
    const auth = await authorizeCompanyRoute({ moduleKey: 'quotes', action: 'manage' });
    if (!auth.success) return auth.response;

    const body = await request.json();
    const { email, subject, message, locale: rawLocale } = body as {
      email?: string;
      subject?: string;
      message?: string;
      locale?: string;
    };

    const locale: 'en' | 'fr' = rawLocale === 'fr' ? 'fr' : 'en';
    const { id } = await params;
    const quote = await getQuoteById(auth.tenant, id);
    if (!quote) {
      return NextResponse.json({ success: false, message: 'Quote not found' }, { status: 404 });
    }

    if (!['draft', 'sent', 'rejected'].includes(quote.status) || quote.signedStatus === 'signed') {
      return NextResponse.json(
        { success: false, message: 'Cannot send a signed quote from its current status' },
        { status: 403 }
      );
    }

    const recipientEmail = typeof email === 'string' && email.trim()
      ? email.trim()
      : quote.clientSnapshot.email?.trim() ?? '';

    if (!recipientEmail) {
      return NextResponse.json({ success: false, message: 'Client email is required' }, { status: 400 });
    }

    // Basic email format validation
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(recipientEmail)) {
      return NextResponse.json({ success: false, message: 'Invalid email address' }, { status: 400 });
    }

    const companyResult = await getCompanyProfileByUserId(auth.tenant, await resolveCompanyOwnerUserId({ userId: auth.user.id, companyId: auth.companyId }));
    const company = companyResult.success ? (companyResult.profile as Record<string, unknown>) : null;

 // gen pdf
    const computedLines = quote.lineItems.map((item) =>
      computeQuoteLine({
        kind: item.kind,
        quantity: item.quantity,
        unitPriceExcludingTax: item.unitPriceExcludingTax,
        baseUnitPriceExcludingTax: item.baseUnitPriceExcludingTax,
        discountPercentage: item.discountPercentage,
        vatRate: item.vatRate,
      })
    );

    const lineItems = quote.lineItems.map((item, idx) => {
      const computed = computedLines[idx];
      return {
        name: item.name,
        quantity: computed.quantity,
        baseUnitPriceExcludingTax: computed.baseUnitPriceExcludingTax,
        unitPriceExcludingTax: computed.unitPriceExcludingTax,
        discountPercentage: computed.discountPercentage,
        vatRate: computed.vatRate,
        totalExcludingTaxBeforeDiscount: computed.totalExcludingTaxBeforeDiscount,
        discountAmountExcludingTax: computed.discountAmountExcludingTax,
        totalExcludingTax: computed.totalExcludingTax,
        vatAmount: computed.vatAmount,
        totalIncludingTax: computed.totalIncludingTax,
        // M04/B1: structure for the structured line table (absent on legacy quotes).
        kind: item.kind ?? 'item',
        number: item.number ?? null,
        level: item.level ?? 0,
        unit: item.unit ?? null,
      };
    });

    const derivedTotals = computedLines.reduce(
      (acc, item) => {
        acc.totalExcludingTaxBeforeDiscount += item.totalExcludingTaxBeforeDiscount;
        acc.totalDiscountExcludingTax += item.discountAmountExcludingTax;
        acc.totalExcludingTax += item.totalExcludingTax;
        acc.totalVat += item.vatAmount;
        acc.totalIncludingTax += item.totalIncludingTax;
        return acc;
      },
      {
        totalExcludingTaxBeforeDiscount: 0,
        totalDiscountExcludingTax: 0,
        totalExcludingTax: 0,
        totalVat: 0,
        totalIncludingTax: 0,
      }
    );

    const quoteData = {
      quoteNumber: quote.quoteNumber,
      date: quote.date,
      status: quote.status,
      clientSnapshot: extractClientSnapshot(quote.clientSnapshot),
      lineItems,
      totalExcludingTaxBeforeDiscount: derivedTotals.totalExcludingTaxBeforeDiscount,
      totalDiscountExcludingTax: derivedTotals.totalDiscountExcludingTax,
      totalExcludingTax: derivedTotals.totalExcludingTax,
      totalVat: derivedTotals.totalVat,
      totalIncludingTax: derivedTotals.totalIncludingTax,
      notes: quote.notes ?? null,
      paymentTerms: quote.paymentTerms ?? null,
      validityDays: quote.validityDays ?? 30,
      // M02/B4: custom fields printed on the PDF (+ company document texts from B6).
      ...(await buildPdfExtras({
        companyId: auth.companyId,
        entity: 'quote',
        customFields: (quote as { customFields?: Record<string, unknown> | null }).customFields,
        locale,
      })),
    };

    const baseCompanyData = company
      ? {
          companyName: (company.companyName as string) || '',
          ownerName: (company.ownerName as string) || '',
          address: (company.address as string | null) ?? null,
          streetNumber: (company.streetNumber as string | null) ?? null,
          streetName: (company.streetName as string | null) ?? null,
          postalCode: (company.postalCode as string | null) ?? null,
          city: (company.city as string | null) ?? null,
          country: (company.country as string | null) ?? null,
          phone: (company.phone as string) || '',
          businessEmail: (company.businessEmail as string) || '',
          vatNumber: (company.vatNumber as string) || '',
          logoUrl: (company.logoUrl as string | null) ?? null,
        }
      : null;

    const createPdfDocument = (logoUrlOverride?: string | null) =>
      React.createElement(QuotePdfTemplate, {
        quote: quoteData,
        company: baseCompanyData
          ? {
              ...baseCompanyData,
              logoUrl: logoUrlOverride ?? baseCompanyData.logoUrl,
            }
          : null,
        locale,
      }) as unknown as React.ReactElement<DocumentProps>;

    let pdfBuffer: Buffer;
    try {
      pdfBuffer = await renderToBuffer(createPdfDocument());
      timer.mark('pdf');
    } catch {
      if (!baseCompanyData?.logoUrl) {
        return NextResponse.json({ success: false, message: 'Failed to generate PDF' }, { status: 500 });
      }
      pdfBuffer = await renderToBuffer(createPdfDocument(''));
    }

    const signatureToken = generateSignToken();
    const signatureTokenExpiry = generateTokenExpiry(30);
    const baseUrl = process.env.NEXT_PUBLIC_APP_URL || request.nextUrl.origin;
    const signUrl = buildSignUrl(signatureToken, baseUrl);

    const tokenUpdateResult = await Quote.updateOne(
      scopedFilter(auth.tenant, 'user', { _id: id }),
      {
        $set: {
          signatureToken,
          signatureTokenExpiry,
          signedStatus: 'not_signed',
          signedAt: null,
          adminReplyMessage: null,
          // Always persist the actual recipient email so reply routes use the right address
          'clientSnapshot.email': recipientEmail,
          // rejectedSignToken intentionally kept: old rejection link returns
          // 'link_no_longer_valid' (410) instead of 'not_found' (404)
        },
      }
    );

    if (tokenUpdateResult.matchedCount === 0) {
      return NextResponse.json({ success: false, message: 'Quote not found' }, { status: 404 });
    }

    // M02/B6: company email template (used when the subject / message is empty; link always kept).
    const validUntil = new Date(new Date(quote.date).getTime() + (quote.validityDays ?? 30) * 24 * 60 * 60 * 1000);
    const sendMessage = await resolveSendMessage({
      companyId: auth.companyId,
      kind: 'quoteSend',
      locale,
      subject,
      message,
      values: {
        clientName: quote.clientSnapshot.fullName,
        documentNumber: quote.quoteNumber,
        amount: new Intl.NumberFormat(locale === 'fr' ? 'fr-FR' : 'en-US', { style: 'currency', currency: 'EUR' }).format(
          derivedTotals.totalIncludingTax / 100
        ),
        dueDate: new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB').format(validUntil),
        companyName: baseCompanyData?.companyName || baseCompanyData?.ownerName || '',
        link: signUrl,
      },
    });

    timer.mark('beforeEmail');
    await sendQuoteEmail({
      to: recipientEmail,
      clientName: quote.clientSnapshot.fullName,
      quoteNumber: quote.quoteNumber,
      quoteDate: quote.date,
      totalIncludingTax: derivedTotals.totalIncludingTax,
      validityDays: quote.validityDays ?? 30,
      signUrl,
      subject: sendMessage.subject,
      messageBody: sendMessage.messageBody,
      locale,
      companyName: baseCompanyData?.companyName || baseCompanyData?.ownerName || 'CRM',
      company: {
        companyName: baseCompanyData?.companyName,
        ownerName: baseCompanyData?.ownerName,
        address: baseCompanyData?.address ?? undefined,
        phone: baseCompanyData?.phone,
        email: baseCompanyData?.businessEmail,
        vatNumber: baseCompanyData?.vatNumber,
        logoUrl: baseCompanyData?.logoUrl,
      },
      clientCompanyName: quote.clientSnapshot.companyName ?? null,
      pdfBuffer,
    });


    if (quote.status === 'draft' || quote.status === 'rejected') {
      timer.mark('email');
      await updateQuoteStatusById(auth.tenant, id, { to: 'sent' });
      timer.mark('status');
    }


    await createActivityLog(auth.user.id, {
      action: 'quote_sent',
      entityType: 'quote',
      entityName: quote.quoteNumber,
      entityId: quote._id,
      metadata: {
        sentTo: recipientEmail,
        quoteEmailSent: true,
        signLinkGenerated: true,
        signatureTokenExpiry: signatureTokenExpiry.toISOString(),
      },
    });

    timer.report('POST /api/quotes/[id]/send', id);
    return NextResponse.json({ success: true, message: 'Quote sent for signing', signUrl });
  } catch (error) {
    console.error('Error sending quote:', error);
    return NextResponse.json(
      { success: false, message: `Error sending quote: ${String(error)}` },
      { status: 500 }
    );
  }
}
