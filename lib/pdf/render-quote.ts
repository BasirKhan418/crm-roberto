/**
 * M03/B5: quote PDF rendering shared by GET /api/quotes/[id]/pdf, the public share-link download and (v3 I26) the
 * signing page's download. The props come from buildQuotePdfProps, the same builder as the PDF attached by the send
 * route (v3 I27). Returns null when the quote is not in the tenant scope.
 */
import type { DocumentProps } from '@react-pdf/renderer';
import React from 'react';

import { finalizeCompanyPdf } from '@/db/repository/trial-documents';
import { getQuoteById } from '@/db/repository/quote';
import { renderPdfToBuffer } from '@/lib/pdf/pdfkit-sync-deflate';
import { buildQuotePdfProps } from '@/lib/pdf/quote-pdf-data';
import { QuotePdfTemplate } from '@/lib/pdf/QuotePdfTemplate';
import type { TenantScope } from '@/lib/tenant';

import type { RenderedPdf } from './render-invoice';

export async function renderQuotePdf(params: {
  tenant: TenantScope;
  companyId: string;
  /** A user of the company (the caller, or the share link's creator) used to resolve the company profile owner. */
  userId: string;
  quoteId: string;
  locale: 'en' | 'fr';
}): Promise<RenderedPdf | null> {
  const quote = await getQuoteById(params.tenant, params.quoteId);
  if (!quote) return null;

  const props = await buildQuotePdfProps({ tenant: params.tenant, companyId: params.companyId, userId: params.userId, quote, locale: params.locale });
  const createPdfDocument = (logoUrlOverride?: string | null) =>
    React.createElement(QuotePdfTemplate, {
      quote: props.quote,
      company: props.company ? { ...props.company, logoUrl: logoUrlOverride ?? props.company.logoUrl } : null,
      locale: params.locale,
    }) as unknown as React.ReactElement<DocumentProps>;

  let pdfBuffer: Buffer;
  try {
    pdfBuffer = await renderPdfToBuffer(createPdfDocument());
  } catch (error) {
    // Some remote logo URLs can fail fetch/decoding in Node PDF rendering: retry once without the logo.
    if (!props.company?.logoUrl) throw error;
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
