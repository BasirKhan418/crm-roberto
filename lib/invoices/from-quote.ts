/**
 * Client report 18 Dec 2026 (I8): the ONE payload of an invoice created from a quote (server-only). Used by
 * POST /api/invoices (quote conversion) and by the dashboard quick action, so both create the same draft: bill-to
 * client, line structure, overall discount, vehicle / project links. The caller creates it with createDraftInvoice
 * (lib/invoice-number.ts): no number of the series until the invoice is issued.
 */
import { unitText } from "@/lib/units/display";
import type mongoose from 'mongoose';

import Client from '@/db/models/Client';
import { lineStructureOf } from '@/db/repository/quote';
import { defaultDocumentNotes } from '@/lib/company-settings/server';
import { scopedFilter, type TenantScope } from '@/lib/tenant';

type Plain = Record<string, unknown>;

function plainOf(value: unknown): Plain {
  if (value && typeof (value as { toObject?: () => unknown }).toObject === 'function') {
    return (value as { toObject: () => Plain }).toObject();
  }
  return (value ?? {}) as Plain;
}

export interface QuoteForInvoice {
  _id: mongoose.Types.ObjectId | string;
  quoteNumber: string;
  subject?: string | null;
  clientId: mongoose.Types.ObjectId | string;
  clientSnapshot: unknown;
  billToClientId?: unknown;
  lineItems: unknown[];
  totalExcludingTax: number;
  totalVat: number;
  totalIncludingTax: number;
  globalDiscountPercent?: number | null;
  globalDiscountExcludingTax?: number | null;
  notes?: string | null;
  vehicleId?: unknown;
  vehicleSnapshot?: unknown;
  projectId?: unknown;
}

export async function quoteToDraftInvoicePayload(params: {
  tenant: TenantScope;
  userId: mongoose.Types.ObjectId | string;
  companyId: mongoose.Types.ObjectId | string | null | undefined;
  quote: QuoteForInvoice;
  date: Date;
  dueDate: Date;
  subject?: string | null;
  notes?: string | null;
  /** Language of the company's default notes, used when neither the request nor the quote has notes. */
  locale?: 'en' | 'fr';
  customFields?: unknown;
}): Promise<Plain> {
  const { tenant, quote } = params;
  const quoteClientSnapshot = plainOf(quote.clientSnapshot);

  const sourceClient = await Client.findOne(scopedFilter(tenant, 'user', { _id: quote.clientId }))
    .select('billingEmail email')
    .lean<{ billingEmail?: string | null; email?: string | null } | null>();
  const preferredInvoiceEmail = sourceClient?.billingEmail ?? sourceClient?.email ?? (quoteClientSnapshot.email as string | null | undefined) ?? null;

  // Test report v3 I22: a quote with a bill-to (client facturé) is invoiced to it; the maître d'ouvrage stays as owner.
  const quoteBillToId = quote.billToClientId;
  const billToClient =
    quoteBillToId && String(quoteBillToId) !== String(quote.clientId)
      ? await Client.findOne(scopedFilter(tenant, 'user', { _id: quoteBillToId }))
          .select('_id fullName email billingEmail phone address addressDetails companyName vatNumber')
          .lean<{ _id: unknown; fullName: string; email?: string | null; billingEmail?: string | null; phone?: string | null; address?: string | null; addressDetails?: unknown; companyName?: string | null; vatNumber?: string | null } | null>()
      : null;

  // Client report 27 Dec 2026: the default notes of the company for an invoice (Settings), editable on the draft.
  const notes =
    params.notes ??
    quote.notes ??
    (params.companyId ? await defaultDocumentNotes({ companyId: String(params.companyId), kind: 'invoice', locale: params.locale ?? 'fr' }) : null);

  return {
    userId: params.userId,
    companyId: params.companyId,
    quoteId: quote._id,
    quoteNumber: quote.quoteNumber,
    date: params.date,
    dueDate: params.dueDate,
    subject: params.subject ?? quote.subject ?? null,
    clientId: billToClient ? billToClient._id : quote.clientId,
    clientSnapshot: billToClient
      ? {
          fullName: billToClient.fullName,
          email: billToClient.billingEmail ?? billToClient.email ?? null,
          phone: billToClient.phone ?? null,
          address: billToClient.address ?? null,
          addressDetails: billToClient.addressDetails ?? null,
          companyName: billToClient.companyName ?? null,
          vatNumber: billToClient.vatNumber ?? null,
        }
      : { ...quoteClientSnapshot, email: preferredInvoiceEmail },
    ...(billToClient ? { ownerClientId: quote.clientId, ownerSnapshot: quoteClientSnapshot } : {}),
    // M04/B1: lines are copied with their structure (kind, number, level, unit, sourceRowId) in order;
    // sections/notes are zero-amount lines, so the invoice totals equal the quote totals.
    lineItems: quote.lineItems.map((line) => {
      const plain = plainOf(line);
      const structure = lineStructureOf(plain as Parameters<typeof lineStructureOf>[0]);
      return { ...plain, ...structure, ...(structure.unit ? { unit: unitText(structure.unit) } : {}) };
    }),
    totalExcludingTax: quote.totalExcludingTax,
    totalVat: quote.totalVat,
    totalIncludingTax: quote.totalIncludingTax,
    // Client report 17 Dec 2026 B3/B4: the quote's overall discount follows it, so the invoice totals and its PDF
    // (« Remise ») match the quote to the cent.
    globalDiscountPercent: quote.globalDiscountPercent ?? 0,
    globalDiscountExcludingTax: quote.globalDiscountExcludingTax ?? 0,
    notes,
    customFields: params.customFields,
    // Garage sector: the vehicle and the repair order of the quote follow it to the invoice.
    ...(quote.vehicleId ? { vehicleId: quote.vehicleId, vehicleSnapshot: quote.vehicleSnapshot ?? null } : {}),
    ...(quote.projectId ? { projectId: quote.projectId } : {}),
  };
}
