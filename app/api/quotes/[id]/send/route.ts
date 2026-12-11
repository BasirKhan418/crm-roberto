import { NextRequest, NextResponse } from 'next/server';

import { createStageTimer } from '@/lib/diagnostics/stage-timer';
import Quote from '@/db/models/Quote';
import { resolveCompanyOwnerUserId } from '@/db/repository/company-owner';
import { getCompanyProfileByUserId } from '@/db/repository/cprofile';
import { getQuoteById, updateQuoteStatusById } from '@/db/repository/quote';
import { createActivityLog } from '@/db/repository/activity';
import { trialEmailGate, trialQuotaGate } from '@/db/repository/trial';
import { authorizeCompanyRoute } from '@/lib/company-route-access';
import { previewSendEmailTemplate, resolveSendMessage } from '@/lib/company-settings/server';
import { scopedFilter } from '@/lib/tenant';
import { sendQuoteEmail } from '@/lib/email';
import { extractClientSnapshot } from '@/lib/address';
import { computeQuoteLine } from '@/lib/quote-calculations';
import { missingCompanyInfo, type CompanyInfoSource } from '@/lib/quotes/company-info';
import { enqueueDocumentDelivery, pdfRenderMode, renderPdfSpec, type PdfDocumentSpec } from '@/lib/pdf/delivery';
import { buildSignUrl, generateSignToken, generateTokenExpiry } from '@/lib/tokens';
import { buildPdfExtras } from '@/lib/custom-fields/pdf-server';
import { createI18nKey } from "@/lib/i18n/messages";
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";
import { supplySplitFor } from '@/lib/vehicles/supply-split-server';
import type { VehicleSnapshot } from '@/lib/vehicles/format';

export const runtime = 'nodejs';

interface RouteParams {
  params: Promise<{ id: string }>;
}

/**
 * M02/F5: GET /api/quotes/[id]/send?locale=en|fr → the company's "quote send" email template rendered for
 * this quote, to prefill the send modal. {{link}} stays literal (the signing link only exists at send time).
 * Same authorization as POST. `subject` / `body` are null when the company has no template for that locale.
 * `missingCompanyInfo` (test report C8): the company details the quote would show empty ("phone", "address",
 * "vatNumber"), so the modal can warn before sending, with a link to the company profile.
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'quotes', action: 'manage' });
    if (!auth.success) return auth.response;

    const locale: 'en' | 'fr' = request.nextUrl.searchParams.get('locale') === 'fr' ? 'fr' : 'en';
    const { id } = await params;
    const quote = /^[a-f0-9]{24}$/i.test(id) ? await getQuoteById(auth.tenant, id) : null;
    if (!quote) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.quoteNotFound") }, { status: 404 });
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
    const missing = missingCompanyInfo(companyResult.success ? (companyResult.profile as CompanyInfoSource) : null);
    return NextResponse.json({ success: true, subject: preview.subject, body: preview.body, missingCompanyInfo: missing });
  } catch (error) {
    console.error('[GET /api/quotes/[id]/send]', error);
    return NextResponse.json({ success: false, message: createI18nKey("serverMessages.internalError") }, { status: 500 });
  }
}

export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    // KI-004 diagnostics: per-stage timings, logged only when a send is slow (> 3 s); never logs content.
    const timer = createStageTimer();
    const auth = await authorizeCompanyRoute({ moduleKey: 'quotes', action: 'manage' });
    if (!auth.success) return auth.response;
    timer.mark('auth');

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
    timer.mark('load');
    if (!quote) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.quoteNotFound") }, { status: 404 });
    }

    if (!['draft', 'sent', 'rejected'].includes(quote.status) || quote.signedStatus === 'signed') {
      return NextResponse.json(
        { success: false, message: createI18nKey("serverMessages.cannotSendASignedQuoteFromIts") },
        { status: 403 }
      );
    }

    const recipientEmail = typeof email === 'string' && email.trim()
      ? email.trim()
      : quote.clientSnapshot.email?.trim() ?? '';

    if (!recipientEmail) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.clientEmailIsRequired") }, { status: 400 });
    }

    // Basic email format validation
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(recipientEmail)) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.invalidEmailAddress") }, { status: 400 });
    }

    // Trial: the PDF counts as a generated document (once per quote) and the send as an email.
    const trialLimited = (await trialQuotaGate(auth.companyId, 'documents', `quote:${String(quote._id)}`)) ?? (await trialEmailGate(auth.companyId));
    if (trialLimited) return trialLimited;
    const deliveryRecord = { companyId: auth.companyId, type: 'quote' as const, id: String(quote._id), number: quote.quoteNumber };

    const companyResult = await getCompanyProfileByUserId(auth.tenant, await resolveCompanyOwnerUserId({ userId: auth.user.id, companyId: auth.companyId }));
    const company = companyResult.success ? (companyResult.profile as Record<string, unknown>) : null;
    timer.mark('profile');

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

    // Garage sector: vehicle details and parts / labour (absent without a vehicle: layout unchanged).
    const quoteVehicle = quote as { companyId?: unknown; vehicleId?: unknown; vehicleSnapshot?: VehicleSnapshot | null };
    const vehicleExtras = quoteVehicle.vehicleId ? { vehicleSnapshot: quoteVehicle.vehicleSnapshot ?? null, supplySplit: await supplySplitFor({ companyId: quoteVehicle.companyId, vehicleId: quoteVehicle.vehicleId, lineItems: quote.lineItems }) } : {};
    const quoteData = {
      ...vehicleExtras,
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
    timer.mark('extras');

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

    // KI-004 (M07-D15): PDF_RENDER_MODE=queue renders + emails in the document-delivery worker; inline renders here.
    const pdfSpec: PdfDocumentSpec = { template: 'quote', props: { quote: quoteData, company: baseCompanyData, locale } };
    const queued = pdfRenderMode() === 'queue';
    let pdfBuffer: Buffer | null = null;
    if (!queued) {
      try {
        pdfBuffer = await renderPdfSpec(pdfSpec, deliveryRecord);
        timer.mark('pdf');
      } catch {
        return NextResponse.json({ success: false, message: createI18nKey("serverMessages.failedToGeneratePdf") }, { status: 500 });
      }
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
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.quoteNotFound") }, { status: 404 });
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

    timer.mark('token');
    const emailParams = {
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
    };

    if (queued) {
      const enqueued = await enqueueDocumentDelivery({
        companyId: auth.companyId,
        userId: auth.user.id,
        record: { type: 'quote', id: String(quote._id), number: quote.quoteNumber },
        pdf: JSON.parse(JSON.stringify(pdfSpec)) as PdfDocumentSpec,
        email: { kind: 'quote', params: JSON.parse(JSON.stringify(emailParams)) },
        after: {
          kind: 'quote',
          quoteId: String(quote._id),
          markSent: quote.status === 'draft' || quote.status === 'rejected',
          activity: { sentTo: recipientEmail, signatureTokenExpiry: signatureTokenExpiry.toISOString() },
        },
      });
      if (enqueued) {
        timer.mark('enqueue');
        timer.report('POST /api/quotes/[id]/send', id);
        // Additive key: the email leaves from the worker; the quote turns "sent" once it did.
        return NextResponse.json({ success: true, message: createI18nKey("serverMessages.quoteSentForSigning"), signUrl, delivery: 'queued' });
      }
      // Valkey unreachable: deliver in this request (never lose the send).
      try {
        pdfBuffer = await renderPdfSpec(pdfSpec, deliveryRecord);
        timer.mark('pdf');
      } catch {
        return NextResponse.json({ success: false, message: createI18nKey("serverMessages.failedToGeneratePdf") }, { status: 500 });
      }
    }

    await sendQuoteEmail({ ...emailParams, pdfBuffer: pdfBuffer ?? undefined });
    timer.mark('email');


    if (quote.status === 'draft' || quote.status === 'rejected') {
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
    return NextResponse.json({ success: true, message: createI18nKey("serverMessages.quoteSentForSigning"), signUrl });
  } catch (error) {
    console.error('Error sending quote:', error);
    return NextResponse.json(
      { success: false, message: unexpectedErrorMessage(error, "Error sending quote") },
      { status: 500 }
    );
  }
}
