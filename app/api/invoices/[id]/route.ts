import mongoose from 'mongoose';
import { NextRequest, NextResponse } from 'next/server';

import ConnectDb from '@/db/connectDb';
import Client from '@/db/models/Client';
import { releaseAmendmentInvoice } from '@/db/repository/amendment-invoice';
import { releaseClaimInvoice } from '@/db/repository/claim-billing';
import Invoice from '@/db/models/Invoice';
import Payment from '@/db/models/Payment';
import Quote from '@/db/models/Quote';
import { authorizeCompanyRoute } from '@/lib/company-route-access';
import { invalidateConstructionDashboard } from '@/lib/construction/dashboard-cache';
import { companyScopeFilter, scopedFilter } from '@/lib/tenant';
import { computeQuoteLine, computeQuoteTotalsFromComputedLines } from '@/lib/quote-calculations';
import { lineStructureOf } from '@/db/repository/quote';
import { isInvoicePastDue } from '@/lib/invoices/overdue';
import { buildValidationError } from '@/utils/api/validation';
import { updateInvoiceSchema } from '@/validators/invoice.schema';
import { documentVehicle, vehicleSet } from '@/lib/vehicles/document-link';
import { customFieldsForUpdate } from '@/lib/custom-fields/route-helpers';
import { createI18nKey } from '@/lib/i18n/messages';
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";

interface RouteParams {
  params: Promise<{ id: string }>;
}

function withComputedInvoiceStatus<T extends { status: string; dueDate?: Date | string | null }>(invoice: T): T {
  if (
    (invoice.status === 'unpaid' || invoice.status === 'partial_paid') &&
    isInvoicePastDue(invoice.dueDate)
  ) {
    return {
      ...invoice,
      status: 'overdue',
    };
  }

  return invoice;
}

export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'invoices', action: 'view' });
    if (!auth.success) return auth.response;

    const { id } = await params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.invoiceNotFound") }, { status: 404 });
    }


    await ConnectDb();
    const userScope = companyScopeFilter({ ...auth.tenant, ownerField: 'userId' });
    const linkedEntityUserScope = companyScopeFilter({ ...auth.tenant, ownerField: 'user' });

    const invoice = await Invoice.findOne({ _id: id, ...userScope }).lean();
    if (!invoice) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.invoiceNotFound") }, { status: 404 });
    }

    // Mark the invoice as read by the owner. Fire-and-forget. Explicitly
    // setting `ownerHasUnread` tells the schema hook not to auto-flip it
    // back to `true`.
    Invoice.updateOne(
      { _id: invoice._id, ...userScope },
      { $set: { ownerHasUnread: false } },
      { timestamps: false, strict: false }
    ).catch(() => {
      // Silent: viewed-at tracking must not break the detail page.
    });

    const normalized = withComputedInvoiceStatus(invoice);
    const client = await Client.findOne({ _id: normalized.clientId, ...linkedEntityUserScope })
      .select('billingEmail')
      .lean<{ billingEmail?: string | null } | null>();

    return NextResponse.json({
      success: true,
      data: {
        ...normalized,
        clientBillingEmail: client?.billingEmail ?? null,
        _id: String(normalized._id),
        quoteId: normalized.quoteId ? String(normalized.quoteId) : null,
        clientId: String(normalized.clientId),
        lineItems: normalized.lineItems.map((line) => ({
          ...line,
          productId: line.productId ? String(line.productId) : null,
        })),
      },
    });
  } catch (error) {
    return NextResponse.json({ success: false, message: unexpectedErrorMessage(error, "Error loading invoice") }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'invoices', action: 'edit' });
    if (!auth.success) return auth.response;

    const body = await request.json();
    const parsed = updateInvoiceSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    }

    const { id } = await params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.invoiceNotFound") }, { status: 404 });
    }


    await ConnectDb();
    const userScope = companyScopeFilter({ ...auth.tenant, ownerField: 'userId' });
    const linkedEntityUserScope = companyScopeFilter({ ...auth.tenant, ownerField: 'user' });

    const payload: {
      subject?: string | null;
      notes?: string | null;
      dueDate?: Date | null;
      lineItems?: Array<{
        lineType: 'catalog' | 'custom' | 'free_text' | 'item';
        productId: mongoose.Types.ObjectId | null;
        productImageUrl: string | null;
        name: string;
        quantity: number;
        unitPriceExcludingTax: number;
        baseUnitPriceExcludingTax: number;
        discountPercentage: number;
        vatRate: number;
        totalExcludingTaxBeforeDiscount: number;
        discountAmountExcludingTax: number;
        totalExcludingTax: number;
        vatAmount: number;
        totalIncludingTax: number;
      }>;
      totalExcludingTax?: number;
      totalVat?: number;
      totalIncludingTax?: number;
      globalDiscountExcludingTax?: number;
      legalRecoveryCourtLocation?: 'luxembourg' | 'esch_sur_alzette' | 'diekirch' | null;
    } = {};

    if ('subject' in parsed.data) {
      payload.subject = parsed.data.subject ?? null;
    }
    if ('notes' in parsed.data) {
      payload.notes = parsed.data.notes ?? null;
    }
    if ('dueDate' in parsed.data) {
      payload.dueDate = parsed.data.dueDate ?? null;
    }
    if ('lineItems' in parsed.data && parsed.data.lineItems) {
      const computedLineItems = parsed.data.lineItems.map((item) => {
        if (item.lineType === 'free_text') {
          return {
            lineType: 'free_text' as const,
            productId: null,
            productImageUrl: null,
            name: item.name,
            quantity: 1,
            unitPriceExcludingTax: 0,
            baseUnitPriceExcludingTax: 0,
            discountPercentage: 0,
            vatRate: 0,
            totalExcludingTaxBeforeDiscount: 0,
            discountAmountExcludingTax: 0,
            totalExcludingTax: 0,
            vatAmount: 0,
            totalIncludingTax: 0,
          };
        }

        const computed = computeQuoteLine({
          kind: item.kind,
          quantity: item.quantity,
          unitPriceExcludingTax: item.unitPriceExcludingTax,
          baseUnitPriceExcludingTax: item.baseUnitPriceExcludingTax,
          discountPercentage: item.discountPercentage,
          vatRate: item.vatRate,
        });

        return {
          lineType: (item.lineType === 'catalog' ? 'catalog' : item.lineType === 'item' ? 'item' : 'custom') as 'catalog' | 'custom' | 'item',
          productId: item.lineType === 'catalog' && item.productId ? new mongoose.Types.ObjectId(item.productId) : null,
          productImageUrl: item.lineType === 'catalog' ? item.productImageUrl ?? null : null,
          name: item.name,
          quantity: computed.quantity,
          unitPriceExcludingTax: computed.unitPriceExcludingTax,
          baseUnitPriceExcludingTax: computed.baseUnitPriceExcludingTax,
          discountPercentage: computed.discountPercentage,
          vatRate: computed.vatRate,
          totalExcludingTaxBeforeDiscount: computed.totalExcludingTaxBeforeDiscount,
          discountAmountExcludingTax: computed.discountAmountExcludingTax,
          totalExcludingTax: computed.totalExcludingTax,
          vatAmount: computed.vatAmount,
          totalIncludingTax: computed.totalIncludingTax,
          // M04/B1: keep the line structure of invoices converted from structured quotes.
          ...lineStructureOf(item),
        };
      });

      // Client report 17 Dec 2026 B3/B4: an invoice converted from a quote keeps its overall discount.
      const discountSource = await Invoice.findOne({ _id: id, ...userScope }).select('globalDiscountPercent').lean<{ globalDiscountPercent?: number | null } | null>();
      const totals = computeQuoteTotalsFromComputedLines(computedLineItems, discountSource?.globalDiscountPercent ?? 0);

      payload.lineItems = computedLineItems;
      payload.totalExcludingTax = totals.totalExcludingTax;
      payload.totalVat = totals.totalVat;
      payload.totalIncludingTax = totals.totalIncludingTax;
      payload.globalDiscountExcludingTax = totals.globalDiscountExcludingTax;
    }
    if ('legalRecoveryCourtLocation' in parsed.data) {
      payload.legalRecoveryCourtLocation = parsed.data.legalRecoveryCourtLocation ?? null;
    }
    const existing = await Invoice.findOne({ _id: id, ...userScope }).select('status quoteId sentAt invoiceKind clientId vehicleId vehicleSnapshot.mileageKm').lean<{
      status: string;
      quoteId?: mongoose.Types.ObjectId | null;
      sentAt?: Date | null;
      invoiceKind?: string | null;
      clientId: mongoose.Types.ObjectId;
      vehicleId?: mongoose.Types.ObjectId | null;
      vehicleSnapshot?: { mileageKm?: number | null } | null;
    } | null>();

    if (!existing) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.invoiceNotFound") }, { status: 404 });
    }

    // M07/B5 (§4.1): advance / progress / final invoices and credit notes are immutable once issued (a credit note
    // corrects them). Standard invoices keep their pre-M07 editing rules.
    if ((existing as { invoiceKind?: string | null }).invoiceKind && (existing as { invoiceKind?: string | null }).invoiceKind !== 'standard') {
      return NextResponse.json({ success: false, message: createI18nKey('billing.immutable') }, { status: 409 });
    }

    const updatesVehicle = parsed.data.vehicleId !== undefined || parsed.data.vehicleMileageKm !== undefined;
    const updatesEditableFields = 'subject' in parsed.data || 'notes' in parsed.data || 'dueDate' in parsed.data || 'lineItems' in parsed.data || updatesVehicle;
    // Client report 17 Dec 2026 (I8): an issued invoice (numbered) is never edited, whatever its origin; corrections
    // go through a credit note. Only a draft is editable.
    if (updatesEditableFields && existing.status !== 'draft') {
      return NextResponse.json({ success: false, code: 'invoice_issued', message: createI18nKey('billing.immutable') }, { status: 409 });
    }
    const isQuoteBasedInvoice = Boolean(existing.quoteId);
    const isSentInvoice = Boolean(existing.sentAt);
    const isEditableManualInvoice = !isQuoteBasedInvoice && !isSentInvoice;
    // Client report 27 Dec 2026: the notes of every draft stay editable until it is validated, also on an invoice made
    // from a quote (its lines, subject and amounts remain those of the signed quote).
    const updatesOnlyNotes = 'notes' in parsed.data && !('subject' in parsed.data) && !('dueDate' in parsed.data) && !('lineItems' in parsed.data) && !updatesVehicle;
    if (updatesEditableFields && !isEditableManualInvoice && !(updatesOnlyNotes && !isSentInvoice)) {
      return NextResponse.json(
        { success: false, message: createI18nKey("serverMessages.onlyUnsentManualInvoicesCanBeEdited") },
        { status: 403 }
      );
    }

    // Garage sector: the vehicle printed on the invoice (an editable manual invoice only, checked above).
    if (updatesVehicle) {
      const vehicle = await documentVehicle({
        companyId: auth.companyObjectId,
        clientId: existing.clientId,
        input: parsed.data,
        current: { vehicleId: existing.vehicleId ?? null, clientId: existing.clientId, mileageKm: existing.vehicleSnapshot?.mileageKm ?? null },
        source: { kind: 'invoice', id },
      });
      if (!vehicle.ok) return vehicle.response;
      Object.assign(payload as Record<string, unknown>, vehicleSet(vehicle.value));
    }

    // M02/B3: custom values. An issued invoice (sent, or created from a quote: the same rule that locks its
    // lines above) may only change values of definitions that are NOT printed on the PDF.
    const cf = await customFieldsForUpdate({ companyId: auth.companyId, entity: 'invoice', scope: auth.tenant, id, input: parsed.data.customFields });
    if (!cf.ok) return cf.response;
    if (cf.value !== undefined) {
      const printedKeys = new Set(cf.definitions.filter((definition) => definition.showOnPdf).map((definition) => definition.key));
      if (!isEditableManualInvoice && cf.changedKeys.some((key) => printedKeys.has(key))) {
        return NextResponse.json({ success: false, message: createI18nKey('invoice.immutable') }, { status: 409 });
      }
      (payload as Record<string, unknown>).customFields = cf.value;
    }

    if ('legalRecoveryCourtLocation' in parsed.data && existing.status === 'paid') {
      return NextResponse.json(
        { success: false, message: createI18nKey("serverMessages.paidInvoicesCannotBeUsedForLegal") },
        { status: 403 }
      );
    }

    // Client report 18 Dec 2026 (I8): the "still a draft" condition is part of the write itself, so an invoice issued
    // by someone else between the check above and this update is never edited.
    const updated = await Invoice.findOneAndUpdate(
      { _id: id, ...userScope, ...(updatesEditableFields ? { status: 'draft' } : {}) },
      payload,
      { returnDocument: 'after', runValidators: true }
    ).lean();

    if (!updated) {
      if (updatesEditableFields) {
        return NextResponse.json({ success: false, code: 'invoice_issued', message: createI18nKey('billing.immutable') }, { status: 409 });
      }
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.invoiceNotFound") }, { status: 404 });
    }
    await invalidateConstructionDashboard(auth.companyId); // M08/B3: dashboard version bump (never throws).

    const normalized = withComputedInvoiceStatus(updated);
    const client = await Client.findOne({ _id: normalized.clientId, ...linkedEntityUserScope })
      .select('billingEmail')
      .lean<{ billingEmail?: string | null } | null>();

    return NextResponse.json({
      success: true,
      data: {
        ...normalized,
        clientBillingEmail: client?.billingEmail ?? null,
        _id: String(normalized._id),
        quoteId: normalized.quoteId ? String(normalized.quoteId) : null,
        clientId: String(normalized.clientId),
        lineItems: normalized.lineItems.map((line) => ({
          ...line,
          productId: line.productId ? String(line.productId) : null,
        })),
      },
    });
  } catch (error) {
    return NextResponse.json({ success: false, message: unexpectedErrorMessage(error, "Error updating invoice") }, { status: 500 });
  }
}

export async function DELETE(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'invoices', action: 'delete' });
    if (!auth.success) return auth.response;

    const { id } = await params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.invoiceNotFound") }, { status: 404 });
    }


    await ConnectDb();
    const userScope = companyScopeFilter({ ...auth.tenant, ownerField: 'userId' });

    const invoice = await Invoice.findOne({ _id: id, ...userScope }).select('_id quoteId invoiceNumber invoiceKind creditedAmountExclTax claimId claimPayer status').lean();
    if (!invoice) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.invoiceNotFound") }, { status: 404 });
    }

    // M07/B5: project-billing invoices, credit notes and credited invoices are legal records tied to work-item
    // quantities and credit notes: never deleted (409). Other standard invoices keep their pre-M07 rule.
    const kind = (invoice as { invoiceKind?: string | null }).invoiceKind;
    // Client report 18 Dec 2026 (R29): the refusal names the action asked for (delete, not "modify").
    if ((kind && kind !== 'standard') || Number((invoice as { creditedAmountExclTax?: number | null }).creditedAmountExclTax ?? 0) > 0) {
      return NextResponse.json({ success: false, code: 'invoice_issued', message: createI18nKey('invoices.draft.issuedNotDeletable') }, { status: 409 });
    }

    // Client report 17 Dec 2026 (I8): a numbered invoice is never deleted (no gap in the series); only a draft is.
    if ((invoice as { status?: string }).status !== 'draft') {
      return NextResponse.json({ success: false, code: 'invoice_issued', message: createI18nKey('invoices.draft.issuedNotDeletable') }, { status: 409 });
    }

    // Client report 18 Dec 2026 (I8): the delete itself is limited to a draft (an invoice issued meanwhile stays).
    const removed = await Invoice.deleteOne({ _id: invoice._id, ...userScope, status: 'draft' });
    if (!removed.deletedCount) {
      return NextResponse.json({ success: false, code: 'invoice_issued', message: createI18nKey('invoices.draft.issuedNotDeletable') }, { status: 409 });
    }
    await Payment.deleteMany({ invoiceId: invoice._id, ...userScope });
    await invalidateConstructionDashboard(auth.companyId); // M08/B3: dashboard version bump (never throws).

    await Quote.updateMany(
      scopedFilter(auth.tenant, 'user', {
        $or: [
          ...(invoice.quoteId ? [{ _id: invoice.quoteId }] : []),
          { invoiceId: invoice._id },
        ],
      }),
      { $set: { convertedToInvoice: false, invoiceId: null, invoicepdfUrl: null } }
    );
    // Garage sector: the accepted additional work it billed can be invoiced again.
    await releaseAmendmentInvoice(auth.companyObjectId, invoice._id as mongoose.Types.ObjectId);
    // Garage sector (§15): the claim payer it billed can be invoiced again.
    await releaseClaimInvoice(auth.companyObjectId, invoice as unknown as { _id: mongoose.Types.ObjectId; invoiceNumber?: string; claimId?: mongoose.Types.ObjectId | null; claimPayer?: string | null }, auth.user.id);

    return NextResponse.json({ success: true, message: createI18nKey("serverMessages.invoiceDeleted") });
  } catch (error) {
    return NextResponse.json({ success: false, message: unexpectedErrorMessage(error, "Error deleting invoice") }, { status: 500 });
  }
}
