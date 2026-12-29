/**
 * M03/B5: invoice PDF rendering shared by GET /api/invoices/[id]/pdf and the public share-link download
 * (moved unchanged from the route). Returns null when the invoice is not in the tenant scope.
 */
import type { DocumentProps } from '@react-pdf/renderer';
import { finalizeCompanyPdf } from "@/db/repository/trial-documents";
import { renderPdfToBuffer } from '@/lib/pdf/pdfkit-sync-deflate';
import React from 'react';

import ConnectDb from '@/db/connectDb';
import Invoice from '@/db/models/Invoice';
import Payment from '@/db/models/Payment';
import { resolveCompanyOwnerUserId } from '@/db/repository/company-owner';
import { getCompanyProfileByUserId } from '@/db/repository/cprofile';
import { insuranceFields } from '@/lib/pdf/company-data';
import { extractClientSnapshot } from '@/lib/address';
import { buildPdfExtras } from '@/lib/custom-fields/pdf-server';
import { formatInvoiceDisplayNumber } from '@/lib/i18n/messages';
import { InvoicePdfTemplate } from '@/lib/pdf/InvoicePdfTemplate';
import { PROJECT_BILLING_PDF_FIELDS, projectBillingPdfDataOf } from '@/lib/pdf/project-billing-pdf';
import { withProjectTermLabel } from '@/lib/pdf/project-billing-terms';
import { scopedFilter, type TenantScope } from '@/lib/tenant';
import { buildInvoicePayUrl, isTokenExpired } from '@/lib/tokens';
import { supplySplitFor } from '@/lib/vehicles/supply-split-server';
import { loadAttentionLine } from '@/lib/clients/attention-server';
import { unitText } from '@/lib/units/display';

export type RenderedPdf = { buffer: Buffer; fileName: string };

export async function renderInvoicePdf(params: {
  tenant: TenantScope;
  companyId: string;
  invoiceId: string;
  locale: 'en' | 'fr';
  /** Base URL of the payment link printed on the PDF. */
  appUrl: string;
  /** Client spec 21 Dec 2026 §4.2: a situation printed as « Décompte n° X ». */
  asStatement?: boolean;
}): Promise<RenderedPdf | null> {
    const locale = params.locale;
    await ConnectDb();

    const invoice = await Invoice.findOne(scopedFilter(params.tenant, 'userId', { _id: params.invoiceId }))
      .select(
        `_id userId clientId invoiceNumber quoteNumber subject claimId date dueDate status lineItems totalExcludingTax totalVat totalIncludingTax globalDiscountPercent globalDiscountExcludingTax creditedAmountInclTax depositPercentage notes paymentToken paymentTokenExpiry clientSnapshot ownerSnapshot creditNoteOfInvoiceId customFields companyId vehicleId vehicleSnapshot ${PROJECT_BILLING_PDF_FIELDS}`
      )
      .lean();

    if (!invoice) {
      return null;
    }

    // Client report 16 Dec 2026: a credit note issued before it carried the maître d'ouvrage prints the original's.
    let ownerSnapshot = invoice.ownerSnapshot as { fullName?: unknown; companyName?: string | null } | null | undefined;
    const creditOfId = (invoice as { creditNoteOfInvoiceId?: unknown }).creditNoteOfInvoiceId;
    if (!ownerSnapshot?.fullName && invoice.invoiceKind === 'credit_note' && creditOfId) {
      const original = await Invoice.findOne(scopedFilter(params.tenant, 'userId', { _id: creditOfId }))
        .select('ownerSnapshot')
        .lean<{ ownerSnapshot?: { fullName?: unknown; companyName?: string | null } | null } | null>();
      ownerSnapshot = original?.ownerSnapshot ?? null;
    }

    const invoiceOwnerId = String(invoice.userId);
    const companyResult = await getCompanyProfileByUserId(params.tenant, await resolveCompanyOwnerUserId({ userId: invoiceOwnerId, companyId: params.companyId }));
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

    const appUrl = params.appUrl;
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
      // M04/B1: structure of invoices converted from structured quotes (absent on legacy invoices).
      kind: (item as { kind?: string | null }).kind ?? 'item',
      number: (item as { number?: string | null }).number ?? null,
      level: (item as { level?: number | null }).level ?? 0,
      unit: unitText((item as { unit?: string | null }).unit) || null,
    }));
    const depositPercentage = typeof invoice.depositPercentage === 'number' ? invoice.depositPercentage : 100;

    const totalExcludingTaxBeforeDiscount = computedLineItems.reduce(
      // M04/B1: per-line cents (decimal quantities); identical for integer quantities.
      (sum, item) => sum + Math.round(item.baseUnitPriceExcludingTax * item.quantity),
      0
    );
    // Client report 17 Dec 2026 B3/B4: the overall discount of the source quote is part of the discount shown.
    const totalDiscountExcludingTax = computedLineItems.reduce(
      (sum, item) => sum + item.discountAmountExcludingTax,
      0
    ) + Math.max(0, Number((invoice as { globalDiscountExcludingTax?: number | null }).globalDiscountExcludingTax ?? 0));

    const payments = await Payment.find(
      scopedFilter(params.tenant, 'userId', {
        invoiceId: invoice._id,
        status: 'succeeded',
      })
    )
      .sort({ paidAt: -1, createdAt: -1 })
      .select('amount method type paidAt createdAt')
      .lean();

    const pdfExtras = await buildPdfExtras({
      companyId: params.companyId,
      entity: 'invoice',
      customFields: (invoice as { customFields?: Record<string, unknown> | null }).customFields,
      locale,
    });

    // M07/B5: advance / progress / final / credit-note layout (absent on standard invoices: unchanged PDF).
    // M09/B7: company terminology on the "project" label (project invoices only).
    const projectBilling = await withProjectTermLabel(projectBillingPdfDataOf(invoice as Parameters<typeof projectBillingPdfDataOf>[0]), params.companyId, locale, {
      invoiceId: invoice._id as never,
      projectId: (invoice as { projectId?: unknown }).projectId as never,
      asStatement: params.asStatement === true,
    });
    // A credit note never shows a payment link (it has nothing to collect).
    const pdfPaymentUrl = projectBilling?.kind === 'credit_note' ? null : paymentUrl;

    const invoicePdf = React.createElement(InvoicePdfTemplate, {
      invoice: {
        ...pdfExtras,
        // Garage sector: vehicle details and parts / labour (absent without a vehicle: layout unchanged).
        ...(invoice.vehicleId ? { vehicleSnapshot: invoice.vehicleSnapshot ?? null, supplySplit: await supplySplitFor(invoice) } : {}),
        status: invoice.status,
        invoiceNumber: invoice.invoiceNumber,
        quoteNumber: invoice.quoteNumber ?? null,
        date: invoice.date,
        dueDate: invoice.dueDate ?? null,
        clientSnapshot: { ...extractClientSnapshot(invoice.clientSnapshot), attention: await loadAttentionLine(invoice.companyId, invoice.clientId, locale) },
        ownerSnapshot: ownerSnapshot?.fullName ? { fullName: String(ownerSnapshot.fullName), companyName: ownerSnapshot.companyName ?? null } : null,
        // Garage QA report 18 Dec 2026 (G9, RG14): who the owner line is, and the subject.
        ownerRole: (invoice as { claimId?: unknown }).claimId ? 'insured' : invoice.vehicleId ? 'client' : 'owner',
        subject: (invoice as { subject?: string | null }).subject ?? null,
        lineItems: computedLineItems,
        totalExcludingTaxBeforeDiscount,
        totalDiscountExcludingTax,
        ...(Number((invoice as { globalDiscountExcludingTax?: number | null }).globalDiscountExcludingTax ?? 0) > 0
          ? {
              globalDiscountExcludingTax: Number((invoice as { globalDiscountExcludingTax?: number | null }).globalDiscountExcludingTax),
              globalDiscountPercent: (invoice as { globalDiscountPercent?: number | null }).globalDiscountPercent ?? null,
            }
          : {}),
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
        ...(projectBilling ? { projectBilling } : {}),
        // Client report 17 Dec 2026 (I14/I15): credit notes already issued on this invoice reduce what is left to pay
        // (same figure as the invoice page, the reminder e-mails and the client totals).
        ...(Number((invoice as { creditedAmountInclTax?: number | null }).creditedAmountInclTax ?? 0) > 0 &&
        (invoice as { invoiceKind?: string | null }).invoiceKind !== 'credit_note'
          ? { creditedAmountInclTax: Number((invoice as { creditedAmountInclTax?: number | null }).creditedAmountInclTax) }
          : {}),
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
            ...insuranceFields(profile as Record<string, unknown>),
          }
        : null,
      paymentUrl: pdfPaymentUrl,
      locale,
    }) as unknown as React.ReactElement<DocumentProps>;

    // Trial: counted against the documents quota; trial and TEST-numbered invoices always carry the watermark.
    const pdfBuffer = await finalizeCompanyPdf({
      companyId: params.companyId,
      documentKey: `invoice:${String(invoice._id)}`,
      createdAt: (invoice as { createdAt?: Date | string | null }).createdAt ?? null,
      isTestDocument: (invoice as { isTestDocument?: boolean | null }).isTestDocument ?? false,
      pdf: await renderPdfToBuffer(invoicePdf),
    });
    const attachmentFilename = projectBilling?.asStatement && projectBilling.sequence
      ? `${locale === 'fr' ? 'Decompte' : 'Statement'}-${projectBilling.sequence}-${formatInvoiceDisplayNumber(locale, invoice.invoiceNumber)}.pdf`
      : `${formatInvoiceDisplayNumber(locale, invoice.invoiceNumber)}.pdf`;

    return { buffer: pdfBuffer, fileName: attachmentFilename };
}
