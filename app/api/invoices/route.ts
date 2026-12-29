import mongoose from 'mongoose';
import { z } from 'zod';
import { NextRequest, NextResponse } from 'next/server';

import ConnectDb from '@/db/connectDb';
import Client from '@/db/models/Client';
import Invoice from '@/db/models/Invoice';
import Payment from '@/db/models/Payment';
import Quote from '@/db/models/Quote';
import { createActivityLog } from '@/db/repository/activity';
import { documentIdsWithFailedLastSend, latestSendsByDocument } from '@/db/repository/document-send';
import { ensureInvoiceIndexes } from '@/db/repository/ensureInvoiceIndexes';
import { authorizeCompanyRoute } from '@/lib/company-route-access';
import { numberingConflictResponse } from '@/lib/numbering/http';
import { defaultInvoiceDueDate } from '@/lib/company-settings/server';
import { isInvoicePastDue } from '@/lib/invoices/overdue';
import { projectWriteRefusal } from '@/lib/projects/write-guard';
import { invoiceBucketFilter, invoiceTotalsStages, readInvoiceTotals, type InvoiceMoneyTotals } from '@/lib/invoices/list-stats';
import { isCreditNote } from '@/lib/invoices/kind';
import { INVOICE_SENDS, invoiceSendState, isInvoiceSendFilter } from '@/lib/invoices/send-state';
import { payableTotalOf, remainingDueOf, type InvoiceRetention } from '@/lib/construction/retention';
import { createDraftInvoice } from '@/lib/invoice-number';
import { quoteToDraftInvoicePayload } from '@/lib/invoices/from-quote';
import { normalizeInvoiceNumberSearchTerm } from '@/lib/i18n/messages';
import { computeQuoteLine, computeQuoteTotalsFromComputedLines } from '@/lib/quote-calculations';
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
  sendHistory?: Array<{ sentAt?: Date | null; to?: string[]; cc?: string[] }>;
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
    // Client report 18 Dec 2026 (I15): late from the day after the due date (same rule as the cards).
    if (!isInvoicePastDue(invoice.dueDate)) {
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

    const query: Record<string, unknown> = {};
    const conditions: unknown[] = [];

    if (clientIdParam) {
      query.clientId = new mongoose.Types.ObjectId(clientIdParam);
    }

    // Client report 18 Dec 2026 (I15): the tab filters are the bucket definitions of lib/invoices/list-stats.ts, the
    // ones the KPI cards count with, so a tab and its card always show the same number. "Tous" lists every document
    // (drafts, invoices, credit notes).
    conditions.push(
      invoiceBucketFilter(status ?? 'all', {
        includePartial: request.nextUrl.searchParams.get('includePartial') === 'true',
        // Sidebar badges and tab counters opt in so "unpaid", "partial" and "overdue" are mutually exclusive.
        excludeOverdue: request.nextUrl.searchParams.get('excludeOverdue') === 'true',
      })
    );

    if (searchParam) {
      const normalizedInvoiceSearch = normalizeInvoiceNumberSearchTerm(searchParam);
      const invoiceNumberSearchTerms = Array.from(new Set([searchParam, normalizedInvoiceSearch]));
      conditions.push({
        $or: [
          ...invoiceNumberSearchTerms.map((value) => ({ invoiceNumber: { $regex: escapeRegex(value), $options: 'i' } })),
          { 'clientSnapshot.fullName': { $regex: escapeRegex(searchParam), $options: 'i' } },
        ],
      });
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
      conditions.push(...cfFilters.conditions);
    }

    // Client report 27 Dec 2026: sending status, apart from the payment tabs. A draft is not sendable: in no group.
    const sendStatusParam = request.nextUrl.searchParams.get('sendStatus');
    if (isInvoiceSendFilter(sendStatusParam)) {
      conditions.push({ status: { $ne: 'draft' } });
      if (sendStatusParam === 'sent') conditions.push({ sentAt: { $ne: null } });
      if (sendStatusParam === 'not_sent') conditions.push({ sentAt: null });
      if (sendStatusParam === 'failed') conditions.push({ _id: { $in: await documentIdsWithFailedLastSend(auth.companyId, INVOICE_SENDS) } });
    }

    if (contactIdParam) {
      const contactId = new mongoose.Types.ObjectId(contactIdParam);
      conditions.push({ $or: [{ clientId: contactId }, { ownerClientId: contactId }] });
    }

    query.$and = conditions;
    // Names the statuses it reads (drafts included when asked): see the draft rule of db/models/Invoice.ts.
    query.status = status === 'draft' ? 'draft' : status ? { $ne: 'draft' } : { $in: ['draft', 'unpaid', 'partial_paid', 'paid', 'overdue'] };
    const scopedQuery = scopedFilter(auth.tenant, 'userId', query);

    // Tab counters (hooks/useInvoicesActionCount.ts) only need the number of documents of a bucket.
    if (request.nextUrl.searchParams.get('countOnly') === 'true') {
      const count = await Invoice.countDocuments(scopedQuery);
      return NextResponse.json({ success: true, data: [], pagination: { page: 1, limit, total: count, totalPages: Math.max(1, Math.ceil(count / limit)) } });
    }

    const LIST_FIELDS =
      '_id invoiceNumber quoteId quoteNumber sentAt sendHistory date dueDate status totalExcludingTax totalVat totalIncludingTax depositPercentage depositAmount recurrence.isActive reminderState clientId clientSnapshot.fullName clientSnapshot.email clientSnapshot.address clientSnapshot.addressDetails customFields workflowStep invoiceKind creditedAmountExclTax creditedAmountInclTax retention projectId';
    const findPage = (filter: Record<string, unknown>, sortBy: Record<string, 1 | -1>, from: number, count: number) =>
      count <= 0
        ? Promise.resolve([] as InvoiceListQueryResult[])
        : Invoice.find(filter).select(LIST_FIELDS).sort(sortBy).skip(from).limit(count).lean<InvoiceListQueryResult[]>();

    // Client report 18 Dec 2026 (I8): in the default order of « Tous » the drafts (no number yet) come first, newest
    // first, so a user finds the invoice just created at the top of the list instead of on the last page. Two
    // index-served queries (drafts, then issued documents) instead of one in-memory sort.
    const draftsFirst = !status && sort === 'number_desc';
    const loadItems = async (): Promise<InvoiceListQueryResult[]> => {
      if (!draftsFirst) return findPage(scopedQuery, sortSpec, skip, limit);
      const draftsQuery = scopedFilter(auth.tenant, 'userId', { ...query, status: 'draft' });
      const issuedQuery = scopedFilter(auth.tenant, 'userId', { ...query, status: { $ne: 'draft' } });
      const draftsTotal = await Invoice.countDocuments(draftsQuery);
      const drafts = await findPage(draftsQuery, { createdAt: -1, _id: -1 }, skip, skip < draftsTotal ? limit : 0);
      const issued = await findPage(issuedQuery, sortSpec, Math.max(0, skip - draftsTotal), limit - drafts.length);
      return [...drafts, ...issued];
    };

    const [items, total, totalsRows] = await Promise.all([
      loadItems(),
      Invoice.countDocuments(scopedQuery),
      // Client report 18 Dec 2026 (I15): totals of the WHOLE filtered list (every page), credit notes negative,
      // computed by the aggregation the KPI cards use. The page shows them under the table.
      Invoice.aggregate<InvoiceMoneyTotals>([{ $match: scopedQuery }, ...invoiceTotalsStages()]),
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

    const sendsByInvoiceId = await latestSendsByDocument(auth.companyId, INVOICE_SENDS, paymentInvoiceIds);

    const data = items.map((invoice) => {
      const { sendHistory, ...normalized } = withComputedInvoiceStatus(invoice);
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
        sendState: invoiceSendState({ sentAt: normalized.sentAt, sendHistory, sends: sendsByInvoiceId.get(invoiceId) }),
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
      totals: readInvoiceTotals(totalsRows[0]),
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

      // Client report 18 Dec 2026 (I4): a quote linked to a cancelled project is no longer invoiced.
      const quoteProjectRefusal = await projectWriteRefusal(auth.companyObjectId, (quote as { projectId?: mongoose.Types.ObjectId | null }).projectId ?? null, 'finalInvoice');
      if (quoteProjectRefusal) return quoteProjectRefusal;

      const convertedCustomFields = await customFieldsForCreate({ companyId: auth.companyId, entity: 'invoice', input: parsed.data.customFields });
      if (!convertedCustomFields.ok) return convertedCustomFields.response;

      const convertedDate = new Date();
      const convertedDueDate = parsed.data.dueDate ?? (await defaultInvoiceDueDate({ companyId: auth.companyId, date: convertedDate }));
      // Client report 17 Dec 2026 (I8): the invoice starts as a draft (no number of the series, editable); it gets
      // its number and is locked when it is issued. Client report 18 Dec 2026 (I8): the payload is built by
      // lib/invoices/from-quote.ts, shared with the dashboard quick action (same bill-to, discount and structure).
      const invoice = await createDraftInvoiceDoc(
        auth.tenant,
        await quoteToDraftInvoicePayload({
          tenant: auth.tenant,
          userId,
          companyId: sessionCompanyId,
          quote,
          date: convertedDate,
          dueDate: convertedDueDate,
          subject: parsed.data.subject,
          notes: parsed.data.notes,
          locale: auth.user.locale === 'en' ? 'en' : 'fr',
          customFields: convertedCustomFields.value,
        })
      );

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
    const standaloneProject = await documentProject({ companyId: auth.companyObjectId, clientId: client._id, projectId: parsed.data.projectId, vehicleId: parsed.data.vehicleId ?? null });
    if (!standaloneProject.ok) return standaloneProject.response;
    // Client report 18 Dec 2026 (I4): no new invoice for a cancelled project (a closed one still takes its balance).
    const projectRefusal = await projectWriteRefusal(auth.companyObjectId, standaloneProject.projectId, 'finalInvoice');
    if (projectRefusal) return projectRefusal;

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
