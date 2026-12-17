import mongoose from 'mongoose';
import { z } from 'zod';
import { NextRequest, NextResponse } from 'next/server';

import ConnectDb from '@/db/connectDb';
import Client from '@/db/models/Client';
import Invoice from '@/db/models/Invoice';
import Payment from '@/db/models/Payment';
import Quote from '@/db/models/Quote';
import { createActivityLog } from '@/db/repository/activity';
import { ensureInvoiceIndexes } from '@/db/repository/ensureInvoiceIndexes';
import { authorizeCompanyRoute } from '@/lib/company-route-access';
import { numberingConflictResponse } from '@/lib/numbering/http';
import { defaultInvoiceDueDate } from '@/lib/company-settings/server';
import { getStartOfTomorrow, isInvoiceDueOnOrBeforeToday } from '@/lib/invoices/overdue';
import { isCreditNote, NOT_CREDIT_NOTE_FILTER } from '@/lib/invoices/kind';
import { payableTotalOf, remainingDueOf, type InvoiceRetention } from '@/lib/construction/retention';
import { createDraftInvoice } from '@/lib/invoice-number';
import { normalizeInvoiceNumberSearchTerm } from '@/lib/i18n/messages';
import { computeQuoteLine, computeQuoteTotalsFromComputedLines } from '@/lib/quote-calculations';
import { lineStructureOf } from '@/db/repository/quote';
import { sourceProjectIdOf } from '@/db/repository/quote-project';
import { type TenantScope, scopedFilter } from '@/lib/tenant';
import { buildValidationError } from '@/utils/api/validation';
import { customFieldListConditions, customFieldsForCreate } from '@/lib/custom-fields/route-helpers';
import { customFieldsInputSchema } from '@/validators/custom-field.schema';
import { escapeRegex } from "@/lib/custom-fields/values";
import { createI18nKey } from "@/lib/i18n/messages";
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";
import { trialErrorResponse } from '@/lib/trial/http';
import { documentProject, documentVehicle, vehicleSet } from '@/lib/vehicles/document-link';
import { vehicleLinkInputSchema } from '@/validators/vehicle.schema';

const objectIdSchema = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid id');

const emptyToUndefined = (value: unknown) =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;

const emptyToNull = (value: unknown) =>
  typeof value === 'string' && value.trim() === '' ? null : value;

const toNumber = (value: unknown) => {
  if (typeof value === 'number') {
    return value;
  }

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) {
      return undefined;
    }

    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : value;
  }

  return value;
};

const baseInvoiceSchema = z.object({
  // M02/B6: optional; defaults to the invoice date + the company's paymentTermsDays.
  dueDate: z.preprocess(emptyToUndefined, z.coerce.date().optional()),
  subject: z.preprocess(emptyToNull, z.string().trim().max(200).nullable().optional()),
  notes: z.preprocess(emptyToNull, z.string().trim().max(2000).nullable().optional()),
  // M02/B3: validated against the company's definitions before storing.
  customFields: customFieldsInputSchema,
});

const convertQuoteToInvoiceSchema = baseInvoiceSchema.extend({
  quoteId: objectIdSchema,
});

const standaloneInvoiceSchema = baseInvoiceSchema.extend({
  clientId: objectIdSchema,
  // Garage sector: the client's vehicle, and the repair order (project) the invoice belongs to.
  ...vehicleLinkInputSchema,
  projectId: z.preprocess(emptyToNull, objectIdSchema.nullable().optional()),
  date: z.preprocess(emptyToUndefined, z.coerce.date().optional()),
  subject: z.preprocess(emptyToUndefined, z.string().trim().min(1).max(200)),
  lineItems: z
    .array(
      z.object({
        lineType: z.enum(['catalog', 'custom', 'free_text', 'item']).optional(),
        productId: objectIdSchema.optional().nullable(),
        productImageUrl: z.preprocess(emptyToNull, z.string().trim().url().nullable().optional()),
        name: z.string().trim().min(1),
        quantity: z.preprocess(toNumber, z.number().min(1)),
        unitPriceExcludingTax: z.preprocess(toNumber, z.number().min(0)),
        baseUnitPriceExcludingTax: z.preprocess(toNumber, z.number().min(0).optional()),
        discountPercentage: z.preprocess(toNumber, z.number().min(0).max(100).optional()),
        vatRate: z.preprocess(toNumber, z.number().min(0).max(100)),
        // Test report C6: the unit (m², h, u, …) of a standalone invoice line.
        unit: z.preprocess(emptyToNull, z.string().trim().max(20).nullable().optional()),
      })
    )
    .min(1),
});

type CreatedInvoiceLike = {
  _id: mongoose.Types.ObjectId;
  invoiceNumber: string;
  dueDate?: Date | null;
};

type InvoiceListQueryResult = {
  _id: mongoose.Types.ObjectId;
  invoiceNumber: string;
  quoteId?: mongoose.Types.ObjectId | null;
  quoteNumber?: string | null;
  sentAt?: Date | null;
  date: Date;
  dueDate?: Date | null;
  status: string;
  totalExcludingTax: number;
  totalVat: number;
  totalIncludingTax: number;
  depositPercentage?: number | null;
  depositAmount?: number | null;
  recurrence?: {
    isActive?: boolean;
  } | null;
  reminderState?: {
    level?: number | null;
    lastSentAt?: Date | null;
    nextScheduledAt?: Date | null;
    isPaused?: boolean;
  } | null;
  clientId: mongoose.Types.ObjectId;
  clientSnapshot: {
    fullName: string;
    email?: string | null;
  };
  /** M07/F3 (additive): the list hides "Edit" on project invoices / credit notes / credited invoices (immutable). */
  invoiceKind?: string | null;
  creditedAmountExclTax?: number | null;
  creditedAmountInclTax?: number | null;
  retention?: InvoiceRetention | null;
  projectId?: mongoose.Types.ObjectId | null;
};

type PaymentTimelineItem = {
  invoiceId: mongoose.Types.ObjectId;
  amount: number;
  paidAt?: Date | null;
  createdAt?: Date | null;
};

function getInvoiceDepositTarget(invoice: {
  depositPercentage?: number | null;
  depositAmount?: number | null;
  totalIncludingTax?: number | null;
}): number {
  const invoiceTotal = Math.max(0, Math.round(invoice.totalIncludingTax ?? 0));
  const depositPercentage = typeof invoice.depositPercentage === 'number' ? invoice.depositPercentage : 100;
  const configuredDeposit = Math.max(0, Math.round(invoice.depositAmount ?? 0));

  if (invoiceTotal <= 0 || depositPercentage >= 100 || configuredDeposit <= 0) {
    return 0;
  }

  return Math.min(configuredDeposit, invoiceTotal - 1);
}

async function createDraftInvoiceDoc(tenant: TenantScope, payload: Record<string, unknown>): Promise<CreatedInvoiceLike> {
  const created = await createDraftInvoice({ companyId: tenant.companyId, payload });
  return created as unknown as CreatedInvoiceLike;
}

function withComputedInvoiceStatus<T extends { status: string; dueDate?: Date | string | null }>(invoice: T): T {
  if (
    invoice.status === 'unpaid' ||
    invoice.status === 'partial_paid'
  ) {
    if (!isInvoiceDueOnOrBeforeToday(invoice.dueDate)) {
      return invoice;
    }

    return {
      ...invoice,
      status: 'overdue',
    };
  }

  return invoice;
}

export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'invoices', action: 'view' });
    if (!auth.success) return auth.response;

    await ConnectDb();
    await ensureInvoiceIndexes();

    const statusParam = request.nextUrl.searchParams.get('status');
    const searchParam = request.nextUrl.searchParams.get('search')?.trim();
    const sortParam = request.nextUrl.searchParams.get('sort');
    const clientIdParam = request.nextUrl.searchParams.get('clientId')?.trim();
    // 360° profile: the invoices billed to this contact, or sent for its projects to someone else.
    const contactIdParam = request.nextUrl.searchParams.get('contactId')?.trim();
    const pageParam = Number(request.nextUrl.searchParams.get('page') ?? '1');
    const limitParam = Number(request.nextUrl.searchParams.get('limit') ?? '10');

    const status =
      statusParam === 'draft' ||
      statusParam === 'unpaid' ||
      statusParam === 'partial_paid' ||
      statusParam === 'paid' ||
      statusParam === 'overdue'
        ? statusParam
        : statusParam === 'deposit_paid' || statusParam === 'initial_paid'
          ? 'partial_paid'
        : undefined;

    const sort: 'number_desc' | 'number_asc' | 'date' | 'amount' =
      sortParam === 'number_asc'
        ? 'number_asc'
        : sortParam === 'date'
          ? 'date'
          : sortParam === 'amount'
            ? 'amount'
            : 'number_desc';
    const page = Number.isFinite(pageParam) ? Math.max(1, pageParam) : 1;
    const limit = Number.isFinite(limitParam) ? Math.max(1, Math.min(100, limitParam)) : 10;
    const skip = (page - 1) * limit;

    if ([clientIdParam, contactIdParam].some((id) => id && !objectIdSchema.safeParse(id).success)) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.invalidClientId2") }, { status: 400 });
    }

    const tomorrowStart = getStartOfTomorrow();
    const query: Record<string, unknown> = {};

    if (clientIdParam) {
      query.clientId = new mongoose.Types.ObjectId(clientIdParam);
    }

    // Client report 17 Dec 2026 (I8): the list shows drafts with the issued invoices ("Tous") and on their own tab.
    if (!status) {
      query.status = { $in: ['draft', 'unpaid', 'partial_paid', 'paid', 'overdue'] };
    }

    if (status) {
      if (status === 'overdue') {
        query.$or = [
          { status: 'overdue' },
          {
            status: { $in: ['unpaid', 'partial_paid'] },
                    dueDate: { $lt: tomorrowStart },
          },
        ];
      } else if (status === 'partial_paid') {
        query.status = 'partial_paid';
      } else if (status === 'unpaid' && request.nextUrl.searchParams.get('includePartial') === 'true') {
        // Client report 17 Dec 2026 (I15): the "Impayées" tab counts like the "Impayées" card, partially paid
        // invoices included (they are still unpaid for their remaining amount).
        query.status = { $in: ['unpaid', 'partial_paid'] };
      } else {
        query.status = status;
      }
      // Client report 17 Dec 2026 (I15): a credit note is never a paid (or unpaid) invoice.
      Object.assign(query, NOT_CREDIT_NOTE_FILTER);
    }

    // Sidebar badges opt in to this flag so "unpaid" and "partial_paid" counts
    // exclude invoices that are already surfaced in the "overdue" bucket,
    // keeping the three badges mutually exclusive.
    const excludeOverdueParam = request.nextUrl.searchParams.get('excludeOverdue');
    if (
      excludeOverdueParam === 'true' &&
      (status === 'unpaid' || status === 'partial_paid')
    ) {
      query.$and = [
        ...((query.$and as unknown[] | undefined) ?? []),
        {
          $and: [
            { status: { $ne: 'overdue' } },
            { $or: [{ dueDate: null }, { dueDate: { $exists: false } }, { dueDate: { $gte: tomorrowStart } }] },
          ],
        },
      ];
    }

    if (searchParam) {
      const normalizedInvoiceSearch = normalizeInvoiceNumberSearchTerm(searchParam);
      const invoiceNumberSearchTerms = Array.from(new Set([searchParam, normalizedInvoiceSearch]));
      const searchFilter = {
        $or: [
          ...invoiceNumberSearchTerms.map((value) => ({ invoiceNumber: { $regex: escapeRegex(value), $options: 'i' } })),
          { 'clientSnapshot.fullName': { $regex: escapeRegex(searchParam), $options: 'i' } },
        ],
      };

      if (query.$or) {
        query.$and = [searchFilter, { $or: query.$or as unknown[] }];
        delete query.$or;
      } else {
        query.$or = searchFilter.$or;
      }
    }

    const sortSpec: Record<string, 1 | -1> =
      sort === 'number_asc'
        ? { invoiceNumberYear: 1, invoiceNumberSequence: 1, createdAt: 1 }
        : sort === 'amount'
          ? { totalIncludingTax: -1, createdAt: -1 }
          : sort === 'date'
            ? { date: -1, createdAt: -1 }
            : { invoiceNumberYear: -1, invoiceNumberSequence: -1, createdAt: -1 };

    const cfFilters = await customFieldListConditions({ companyId: auth.companyId, entity: 'invoice', searchParams: request.nextUrl.searchParams });
    if (!cfFilters.ok) return cfFilters.response;
    if (cfFilters.conditions.length > 0) {
      query.$and = [...((query.$and as unknown[] | undefined) ?? []), ...cfFilters.conditions];
    }

    if (contactIdParam) {
      const contactId = new mongoose.Types.ObjectId(contactIdParam);
      query.$and = [...((query.$and as unknown[] | undefined) ?? []), { $or: [{ clientId: contactId }, { ownerClientId: contactId }] }];
    }

    const scopedQuery = scopedFilter(auth.tenant, 'userId', query);

    const [items, total] = await Promise.all([
      Invoice.find(scopedQuery)
        .select(
          '_id invoiceNumber quoteId quoteNumber sentAt date dueDate status totalExcludingTax totalVat totalIncludingTax depositPercentage depositAmount recurrence.isActive reminderState clientId clientSnapshot.fullName clientSnapshot.email clientSnapshot.address clientSnapshot.addressDetails customFields workflowStep invoiceKind creditedAmountExclTax creditedAmountInclTax retention projectId'
        )
        .sort(sortSpec)
        .skip(skip)
        .limit(limit)
        .lean<InvoiceListQueryResult[]>(),
      Invoice.countDocuments(scopedQuery),
    ]);

    const depositTargetByInvoiceId = new Map<string, number>();
    const paymentInvoiceIds: mongoose.Types.ObjectId[] = [];

    for (const invoice of items) {
      paymentInvoiceIds.push(invoice._id);

      const depositTarget = getInvoiceDepositTarget(invoice);
      if (depositTarget <= 0) {
        continue;
      }

      depositTargetByInvoiceId.set(String(invoice._id), depositTarget);
    }

    const depositPaidAtByInvoiceId = new Map<string, Date | null>();
    const totalPaidByInvoiceId = new Map<string, number>();

    if (paymentInvoiceIds.length > 0) {
      const paymentTimeline = await Payment.find(
        scopedFilter(auth.tenant, 'userId', {
          invoiceId: { $in: paymentInvoiceIds },
          status: 'succeeded',
        })
      )
        .select('invoiceId amount paidAt createdAt')
        .sort({ paidAt: 1, createdAt: 1, _id: 1 })
        .lean<PaymentTimelineItem[]>();

      for (const payment of paymentTimeline) {
        const invoiceId = String(payment.invoiceId);
        const paymentAmount = Math.max(0, Math.round(payment.amount ?? 0));
        const nextPaidAmount = (totalPaidByInvoiceId.get(invoiceId) ?? 0) + paymentAmount;
        totalPaidByInvoiceId.set(invoiceId, nextPaidAmount);

        const depositTarget = depositTargetByInvoiceId.get(invoiceId);
        if (!depositTarget || depositPaidAtByInvoiceId.has(invoiceId)) {
          continue;
        }

        if (nextPaidAmount >= depositTarget) {
          depositPaidAtByInvoiceId.set(invoiceId, payment.paidAt ?? payment.createdAt ?? null);
        }
      }
    }

    const data = items.map((invoice) => {
      const normalized = withComputedInvoiceStatus(invoice);
      const invoiceId = String(normalized._id);
      const depositTarget = depositTargetByInvoiceId.get(invoiceId) ?? 0;
      // Client report 17 Dec 2026 (I15): a credit note has nothing to pay (no paid %, no remaining); an invoice owes
      // TTC − credit notes − retention still withheld − payments (same rule as the invoice page and reminders).
      const creditNote = isCreditNote(normalized);
      const payableTotal = payableTotalOf(normalized);
      const amountPaid = creditNote ? 0 : Math.max(0, totalPaidByInvoiceId.get(invoiceId) ?? 0);
      const remainingAmount = creditNote ? 0 : remainingDueOf(normalized, amountPaid);
      const paymentProgressPercent = creditNote
        ? null
        : payableTotal > 0
          ? Math.min(100, Math.round((amountPaid / payableTotal) * 100))
          : 0;

      return {
        ...normalized,
        _id: invoiceId,
        quoteId: normalized.quoteId ? String(normalized.quoteId) : null,
        sentAt: normalized.sentAt ? new Date(normalized.sentAt).toISOString() : null,
        clientId: String(normalized.clientId),
        depositAmount: depositTarget > 0 ? depositTarget : null,
        depositPaidAt: depositTarget > 0 ? depositPaidAtByInvoiceId.get(invoiceId) ?? null : null,
        recurrence: {
          isActive: normalized.recurrence?.isActive === true,
        },
        reminderState: {
          level: Number.isFinite(normalized.reminderState?.level)
            ? Math.max(0, Math.min(4, Math.round(Number(normalized.reminderState?.level))))
            : 0,
          lastSentAt: normalized.reminderState?.lastSentAt
            ? new Date(normalized.reminderState.lastSentAt).toISOString()
            : null,
          nextScheduledAt: normalized.reminderState?.nextScheduledAt
            ? new Date(normalized.reminderState.nextScheduledAt).toISOString()
            : null,
          isPaused: normalized.reminderState?.isPaused === true,
        },
        projectId: normalized.projectId ? String(normalized.projectId) : null,
        amountPaid,
        remainingAmount,
        paymentProgressPercent,
      };
    });

    return NextResponse.json({
      success: true,
      data,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    });
  } catch (error) {
    return NextResponse.json({ success: false, message: unexpectedErrorMessage(error, "Error fetching invoices") }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'invoices', action: 'create' });
    if (!auth.success) return auth.response;

    const userId = auth.user.id;
    const sessionCompanyId = auth.companyObjectId;
    // Quotes, clients and invoice numbers are shared across the whole company.

    const body = await request.json();
    const shouldConvertFromQuote = typeof body?.quoteId === 'string' && body.quoteId.trim().length > 0;

    if (shouldConvertFromQuote) {
      const parsed = convertQuoteToInvoiceSchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
      }

      await ConnectDb();
      await ensureInvoiceIndexes();

      const quote = await Quote.findOne(scopedFilter(auth.tenant, 'user', { _id: parsed.data.quoteId }));
      if (!quote) {
        return NextResponse.json({ message: createI18nKey("serverMessages.quoteNotFound") }, { status: 404 });
      }

      if (quote.signedStatus !== 'signed') {
        return NextResponse.json({ message: createI18nKey("serverMessages.onlySignedQuotesCanBeConvertedTo") }, { status: 422 });
      }

      if (quote.convertedToInvoice || quote.invoiceId) {
        return NextResponse.json({ message: createI18nKey("serverMessages.thisQuoteHasAlreadyBeenConvertedTo") }, { status: 409 });
      }

      // Test report C5: once a project was created from the quote, it is billed from the project (deposits and
      // progress invoices); one full invoice of the quote on top would bill the work twice.
      if (await sourceProjectIdOf(sessionCompanyId, quote._id)) {
        return NextResponse.json({ message: createI18nKey("serverMessages.quoteBilledFromProject") }, { status: 409 });
      }

      const existingInvoice = await Invoice.findOne(scopedFilter(auth.tenant, 'userId', { quoteId: quote._id })).select('_id');
      if (existingInvoice) {
        quote.convertedToInvoice = true;
        quote.invoiceId = existingInvoice._id;
        await quote.save();
        return NextResponse.json({ message: createI18nKey("serverMessages.thisQuoteHasAlreadyBeenConvertedTo") }, { status: 409 });
      }

      const sourceClient = await Client.findOne(scopedFilter(auth.tenant, 'user', { _id: quote.clientId }))
        .select('billingEmail email')
        .lean<{ billingEmail?: string | null; email?: string | null } | null>();

      const preferredInvoiceEmail = sourceClient?.billingEmail ?? sourceClient?.email ?? quote.clientSnapshot.email ?? null;
      // Test report v3 I22: a quote with a bill-to (client facturé) is invoiced to it; the maître d'ouvrage stays as owner.
      const quoteBillToId = (quote as { billToClientId?: unknown }).billToClientId;
      const billToClient =
        quoteBillToId && String(quoteBillToId) !== String(quote.clientId)
          ? await Client.findOne(scopedFilter(auth.tenant, 'user', { _id: quoteBillToId }))
              .select('_id fullName email billingEmail phone address addressDetails companyName vatNumber')
              .lean<{ _id: unknown; fullName: string; email?: string | null; billingEmail?: string | null; phone?: string | null; address?: string | null; addressDetails?: unknown; companyName?: string | null; vatNumber?: string | null } | null>()
          : null;
      const quoteClientSnapshot = (typeof (quote.clientSnapshot as { toObject?: () => unknown })?.toObject === 'function'
        ? (quote.clientSnapshot as unknown as { toObject: () => Record<string, unknown> }).toObject()
        : (quote.clientSnapshot as unknown as Record<string, unknown>));

      const convertedCustomFields = await customFieldsForCreate({ companyId: auth.companyId, entity: 'invoice', input: parsed.data.customFields });
      if (!convertedCustomFields.ok) return convertedCustomFields.response;

      const currentYear = new Date().getFullYear();
      const convertedDate = new Date();
      const convertedDueDate = parsed.data.dueDate ?? (await defaultInvoiceDueDate({ companyId: auth.companyId, date: convertedDate }));
      // Client report 17 Dec 2026 (I8): the invoice starts as a draft (no number of the series, editable); it gets
      // its number and is locked when it is issued.
      void currentYear;
      const invoice = await createDraftInvoiceDoc(auth.tenant, ({
            userId,
            companyId: sessionCompanyId,
            quoteId: quote._id,
            quoteNumber: quote.quoteNumber,
            date: convertedDate,
            dueDate: convertedDueDate,
          subject: parsed.data.subject ?? quote.subject ?? null,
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
              : {
                  ...quoteClientSnapshot,
                  email: preferredInvoiceEmail,
                },
            ...(billToClient ? { ownerClientId: quote.clientId, ownerSnapshot: quoteClientSnapshot } : {}),
            // M04/B1: lines are copied with their structure (kind, number, level, unit, sourceRowId) in order;
            // sections/notes are zero-amount lines, so the invoice totals equal the quote totals.
            lineItems: quote.lineItems.map((line) => {
              const plain = (typeof (line as { toObject?: () => unknown }).toObject === 'function'
                ? (line as unknown as { toObject: () => Record<string, unknown> }).toObject()
                : (line as unknown as Record<string, unknown>));
              return { ...plain, ...lineStructureOf(plain as Parameters<typeof lineStructureOf>[0]) };
            }),
            totalExcludingTax: quote.totalExcludingTax,
            totalVat: quote.totalVat,
            totalIncludingTax: quote.totalIncludingTax,
            // Client report 17 Dec 2026 B3/B4: the quote's overall discount follows it, so the invoice totals and
            // its PDF (« Remise ») match the quote to the cent.
            globalDiscountPercent: (quote as { globalDiscountPercent?: number | null }).globalDiscountPercent ?? 0,
            globalDiscountExcludingTax: (quote as { globalDiscountExcludingTax?: number | null }).globalDiscountExcludingTax ?? 0,
            notes: parsed.data.notes ?? quote.notes ?? null,
            customFields: convertedCustomFields.value,
            // Garage sector: the vehicle and the repair order of the quote follow it to the invoice.
            ...(quote.vehicleId ? { vehicleId: quote.vehicleId, vehicleSnapshot: quote.vehicleSnapshot ?? null } : {}),
            ...(quote.projectId ? { projectId: quote.projectId } : {}),
          }));

      quote.convertedToInvoice = true;
      quote.invoiceId = invoice._id;
      await quote.save();

      await createActivityLog(userId, {
        action: 'invoice_created',
        entityType: 'invoice',
        entityName: invoice.invoiceNumber,
        entityId: String(invoice._id),
        metadata: {
          source: 'quote_conversion',
          quoteNumber: quote.quoteNumber,
          dueDate: invoice.dueDate ? new Date(invoice.dueDate).toISOString() : null,
        },
      });

      return NextResponse.json(
        {
          success: true,
          data: {
            _id: String(invoice._id),
            invoiceNumber: invoice.invoiceNumber,
          },
        },
        { status: 201 }
      );
    }

    const parsed = standaloneInvoiceSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    }

    await ConnectDb();
    await ensureInvoiceIndexes();

    if (!mongoose.Types.ObjectId.isValid(parsed.data.clientId)) {
      return NextResponse.json({ message: createI18nKey("serverMessages.clientNotFound") }, { status: 404 });
    }

    const client = await Client.findOne(scopedFilter(auth.tenant, 'user', { _id: parsed.data.clientId }))
      .select('fullName email billingEmail phone address addressDetails companyName vatNumber')
      .lean<{
        _id: mongoose.Types.ObjectId;
        fullName: string;
        email?: string | null;
        billingEmail?: string | null;
        phone?: string | null;
        address?: string | null;
        addressDetails?: {
          streetNumber?: string | null;
          streetName?: string | null;
          postalCode?: string | null;
          city?: string | null;
          country?: string | null;
        } | null;
        companyName?: string | null;
        vatNumber?: string | null;
      } | null>();

    if (!client) {
      return NextResponse.json({ message: createI18nKey("serverMessages.clientNotFound") }, { status: 404 });
    }

    const standaloneCustomFields = await customFieldsForCreate({ companyId: auth.companyId, entity: 'invoice', input: parsed.data.customFields });
    if (!standaloneCustomFields.ok) return standaloneCustomFields.response;

    // Garage sector: the vehicle and the repair order must be this client's (checked before the invoice is written).
    const standaloneVehicle = await documentVehicle({ companyId: auth.companyObjectId, clientId: client._id, input: parsed.data, source: { kind: 'invoice' } });
    if (!standaloneVehicle.ok) return standaloneVehicle.response;
    const standaloneProject = await documentProject({ companyId: auth.companyObjectId, clientId: client._id, projectId: parsed.data.projectId });
    if (!standaloneProject.ok) return standaloneProject.response;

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
        unit: item.unit ?? null,
      };
    });

    const totals = computeQuoteTotalsFromComputedLines(computedLineItems);
    const currentYear = new Date().getFullYear();
    const standaloneDate = parsed.data.date ?? new Date();
    const standaloneDueDate = parsed.data.dueDate ?? (await defaultInvoiceDueDate({ companyId: auth.companyId, date: standaloneDate }));
    // Client report 17 Dec 2026 (I8): draft first (see the quote conversion above).
    void currentYear;
    const invoice = await createDraftInvoiceDoc(auth.tenant, ({
          userId,
          companyId: sessionCompanyId,
          date: standaloneDate,
          dueDate: standaloneDueDate,
          subject: parsed.data.subject ?? null,
          clientId: client._id,
          clientSnapshot: {
            fullName: client.fullName,
            email: client.billingEmail ?? client.email ?? null,
            phone: client.phone ?? null,
            address: client.address ?? null,
            addressDetails: client.addressDetails ?? null,
            companyName: client.companyName ?? null,
            vatNumber: client.vatNumber ?? null,
          },
          lineItems: computedLineItems,
          totalExcludingTax: totals.totalExcludingTax,
          totalVat: totals.totalVat,
          totalIncludingTax: totals.totalIncludingTax,
          notes: parsed.data.notes ?? null,
          customFields: standaloneCustomFields.value,
          ...vehicleSet(standaloneVehicle.value),
          ...(standaloneProject.projectId ? { projectId: standaloneProject.projectId } : {}),
        }));

    await createActivityLog(userId, {
      action: 'invoice_created',
      entityType: 'invoice',
      entityName: invoice.invoiceNumber,
      entityId: String(invoice._id),
      metadata: {
        source: 'standalone',
        dueDate: invoice.dueDate ? new Date(invoice.dueDate).toISOString() : null,
      },
    });

    return NextResponse.json(
      {
        success: true,
        data: {
          _id: String(invoice._id),
          invoiceNumber: invoice.invoiceNumber,
        },
      },
      { status: 201 }
    );
  } catch (error) {
    const trialAnswer = trialErrorResponse(error);
    if (trialAnswer) return trialAnswer;
    const conflict = numberingConflictResponse(error);
    if (conflict) return conflict;
    return NextResponse.json({ message: unexpectedErrorMessage(error, "Error creating invoice") }, { status: 500 });
  }
}
