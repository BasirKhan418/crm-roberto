/**
 * M03/B5: quote PDF rendering shared by GET /api/quotes/[id]/pdf and the public share-link download
 * (moved unchanged from the route). Returns null when the quote is not in the tenant scope.
 */
import type { DocumentProps } from '@react-pdf/renderer';
import { renderPdfToBuffer } from '@/lib/pdf/pdfkit-sync-deflate';
import { finalizeCompanyPdf } from "@/db/repository/trial-documents";
import React from 'react';

import QuoteSignature from '@/db/models/QuoteSignature';
import { resolveCompanyOwnerUserId } from '@/db/repository/company-owner';
import { getCompanyProfileByUserId } from '@/db/repository/cprofile';
import { getQuoteById } from '@/db/repository/quote';
import { extractClientSnapshot } from '@/lib/address';
import { buildPdfExtras } from '@/lib/custom-fields/pdf-server';
import { QuotePdfTemplate } from '@/lib/pdf/QuotePdfTemplate';
import { computeQuoteLine } from '@/lib/quote-calculations';
import { scopedFilter, type TenantScope } from '@/lib/tenant';

import type { RenderedPdf } from './render-invoice';
import { supplySplitFor } from '@/lib/vehicles/supply-split-server';
import type { VehicleSnapshot } from '@/lib/vehicles/format';

export async function renderQuotePdf(params: {
  tenant: TenantScope;
  companyId: string;
  /** A user of the company (the caller, or the share link's creator) used to resolve the company profile owner. */
  userId: string;
  quoteId: string;
  locale: 'en' | 'fr';
}): Promise<RenderedPdf | null> {
    const locale = params.locale;
    const quote = await getQuoteById(params.tenant, params.quoteId);
    if (!quote) {
      return null;
    }

    const companyResult = await getCompanyProfileByUserId(params.tenant, await resolveCompanyOwnerUserId({ userId: params.userId, companyId: params.companyId }));
    const company = companyResult.success ? (companyResult.profile as Record<string, unknown>) : null;

    const latestSignature = quote.signedStatus === 'signed'
      ? await QuoteSignature.findOne(scopedFilter(params.tenant, 'userId', { quoteId: quote._id, isUsed: true }))
          .sort({ signedAt: -1, createdAt: -1 })
          .select({ signatureDataUrl: 1, signedAt: 1 })
          .lean()
      : null;

    // CRITICAL: Always recompute from base data to guarantee consistency.
    // Never trust stored totals — they may be stale or calculated incorrectly.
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
      signedStatus: quote.signedStatus ?? 'not_signed',
      signedAt: quote.signedAt ?? (latestSignature?.signedAt as Date | undefined) ?? null,
      signatureDataUrl: (latestSignature?.signatureDataUrl as string | undefined) ?? null,
      notes: quote.notes ?? null,
      paymentTerms: quote.paymentTerms ?? null,
      validityDays: quote.validityDays ?? 30,
      // M02/B4: custom fields printed on the PDF (+ company document texts from B6).
      ...(await buildPdfExtras({
        companyId: params.companyId,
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
          rcsNumber: (company.rcsNumber as string | null) ?? null,
          businessAuthorizationNumber: (company.businessAuthorizationNumber as string | null) ?? null,
          matriculeNumber: (company.matriculeNumber as string | null) ?? null,
          iban: (company.iban as string | null) ?? null,
          bankName: (company.bankName as string | null) ?? null,
          legalIdentifier: (company.legalIdentifier as string | null) ?? null,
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
      pdfBuffer = await renderPdfToBuffer(createPdfDocument());
    } catch (error) {
      // Some remote logo URLs can fail fetch/decoding in Node PDF rendering.
      // Retry once without the logo so download still works.
      if (!baseCompanyData?.logoUrl) {
        throw error;
      }
      pdfBuffer = await renderPdfToBuffer(createPdfDocument(''));
    }

    // Trial: counted against the documents quota and watermarked DEMO / TEST when created during the trial.
    pdfBuffer = await finalizeCompanyPdf({
      companyId: params.companyId,
      documentKey: `quote:${String(quote._id)}`,
      createdAt: (quote as { createdAt?: Date | string | null }).createdAt ?? null,
      pdf: pdfBuffer,
    });

    return { buffer: pdfBuffer, fileName: `${quote.quoteNumber}.pdf` };
}
