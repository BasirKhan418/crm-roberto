import ConnectDb from '@/db/connectDb';
import Client from '@/db/models/Client';
import Quote from '@/db/models/Quote';
import QuoteSequence from '../models/QuoteSequence';
import { resolveCompanyMemberUserIds, resolveCompanyOwnerUserId, resolveRecordCompanyId } from '@/db/repository/company-owner';
import { getNumberingConfig, previewNextNumber } from '@/db/repository/company-settings';
import { ensureSequenceAtLeast, nextSequence } from '@/db/repository/counter';
import { initialWorkflowFields } from '@/db/repository/workflow';
import { NumberingConflictError } from '@/lib/invoice-number';
import { counterKey, renderNumber } from '@/lib/numbering/pattern';
import { loadTenantScope } from '@/lib/company-scope';
import { scopedFilter, type TenantScope } from '@/lib/tenant';
import mongoose from 'mongoose';
import { computeQuoteLine, computeQuoteTotalsFromComputedLines, lineMentionOf, normalizeQuoteLineKind, type LineMention, type QuoteLineKind } from '@/lib/quote-calculations';
import type { AddressDetails } from '@/lib/address';
import type { CreateQuoteDTO, UpdateQuoteDTO, UpdateQuoteStatusDTO } from '@/validators/quote.schema';
import { escapeRegex } from "@/lib/custom-fields/values";
import { normaliseRetentionPercent } from '@/lib/construction/retention';
import { assertTrialCapacity, recordTrialUsage } from '@/db/repository/trial';

export type GeneralContractorRecord = { clientId?: mongoose.Types.ObjectId | string | null; name?: string | null; contactName?: string | null; email?: string | null; phone?: string | null };

export type QuoteStatus = 'draft' | 'sent' | 'accepted' | 'refused' | 'rejected';
export type QuoteSignedStatus = 'not_signed' | 'signed';

export interface QuoteListItemRecord {
  _id: string;
  quoteNumber: string;
  date: Date;
  status: QuoteStatus;
  signedStatus?: QuoteSignedStatus;
  convertedToInvoice?: boolean;
  invoiceId?: string | null;
  rejectionAcknowledgedAt?: Date | null;
  statusChangedAt: Date | null;
  totalExcludingTax: number;
  totalVat: number;
  totalIncludingTax: number;
  clientId: string;
  subject?: string | null;
  clientSnapshot: {
    fullName: string;
    email?: string | null;
  };
  vehicleId?: string | null;
  vehicleSnapshot?: { plate: string; make: string | null; model: string | null } | null;
}

export interface QuoteListResult {
  items: QuoteListItemRecord[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

/** Legacy caller shape (user id or company member ids); converted with toQuoteTenantScope(). */
type UserScope = string | string[];

function isTenantScope(value: unknown): value is TenantScope {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value) && 'companyId' in (value as object);
}

/**
 * M01: accepts a TenantScope (preferred) or a legacy user-id scope plus the company id, and returns
 * a TenantScope. Legacy shapes are kept only so older callers keep compiling; the company always
 * comes from the session or the parent record, never from request input.
 */
async function toQuoteTenantScope(
  scope: TenantScope | UserScope,
  companyIdHint?: string | null
): Promise<TenantScope | null> {
  if (isTenantScope(scope)) return scope;
  const userIds = (Array.isArray(scope) ? scope : [scope]).filter((value) => isValidObjectId(String(value)));
  const companyId = await resolveRecordCompanyId({ companyId: companyIdHint, userId: userIds[0] ?? null });
  if (!companyId) return null;
  return { companyId, companyUserIds: userIds.map((value) => new mongoose.Types.ObjectId(String(value))) };
}

function quoteFilter(scope: TenantScope, extra: Record<string, unknown> = {}) {
  return scopedFilter(scope, 'user', extra);
}

/**
 * M01: tenant scope of a quote found by a public token (signing links have no session). The
 * company comes from the record itself (or, for a not-yet-migrated quote, from its owner);
 * null when it cannot be resolved (callers treat that as not found).
 */
export async function resolveQuoteTenantScope(quote: {
  companyId?: mongoose.Types.ObjectId | string | null;
  user?: mongoose.Types.ObjectId | string | null;
}): Promise<TenantScope | null> {
  const companyId = await resolveRecordCompanyId({ companyId: quote.companyId ?? null, userId: quote.user ?? null });
  return companyId ? loadTenantScope(companyId) : null;
}

interface QuoteDeleteRecord {
  _id: string;
  quoteNumber: string;
}

interface QuoteStatusHistoryRecord {
  to: QuoteStatus;
  changedAt?: Date | string | null;
}

interface QuoteListQueryRecord {
  _id: mongoose.Types.ObjectId | string;
  quoteNumber: string;
  date: Date;
  status: QuoteStatus;
  signedStatus?: QuoteSignedStatus;
  convertedToInvoice?: boolean;
  invoiceId?: mongoose.Types.ObjectId | string | null;
  rejectionAcknowledgedAt?: Date | null;
  signedAt?: Date | null;
  updatedAt?: Date | null;
  totalExcludingTax: number;
  totalVat: number;
  totalIncludingTax: number;
  clientId: mongoose.Types.ObjectId | string;
  clientSnapshot: {
    fullName: string;
    email?: string | null;
  };
  statusHistory?: QuoteStatusHistoryRecord[];
}

interface ClientSnapshotRecord {
  fullName: string;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  addressDetails?: AddressDetails | null;
  companyName?: string | null;
  vatNumber?: string | null;
}

interface QuoteRecord {
  _id: string;
  quoteNumber: string;
  date: Date;
  status: QuoteStatus;
  signedStatus?: QuoteSignedStatus;
  convertedToInvoice?: boolean;
  invoiceId?: string | null;
  signatureToken?: string | null;
  signatureTokenExpiry?: Date | null;
  signedAt?: Date | null;
  clientId: string;
  clientSnapshot: ClientSnapshotRecord;
  lineItems: Array<{
    productId?: string | null;
    productImageUrl?: string | null;
    name: string;
    quantity: number;
    baseUnitPriceExcludingTax: number;
    unitPriceExcludingTax: number;
    discountPercentage: number;
    vatRate: number;
    totalExcludingTaxBeforeDiscount: number;
    discountAmountExcludingTax: number;
    totalExcludingTax: number;
    vatAmount: number;
    totalIncludingTax: number;
    /** M04/B1 (additive): line structure; legacy lines read as kind "item", level 0, no number/unit. */
    kind?: QuoteLineKind;
    number?: string | null;
    level?: number;
    unit?: string | null;
    sourceRowId?: string | null;
    /** Client report 18 Dec 2026 B3: « PM » / « Inclus » instead of a price (only present on such lines). */
    mention?: LineMention;
  }>;
  totalExcludingTaxBeforeDiscount: number;
  totalDiscountExcludingTax: number;
  totalExcludingTax: number;
  totalVat: number;
  totalIncludingTax: number;
  /** Client report 17 Dec 2026 B3/B4: overall discount (missing on older quotes = 0). */
  globalDiscountPercent?: number;
  globalDiscountExcludingTax?: number;
  notes?: string | null;
  paymentTerms?: string | null;
  validityDays?: number;
  rejectionComment?: string | null;
  subject?: string | null;
  siteAddress?: string | null;
  tenderReference?: string | null;
  tenderDocumentId?: unknown;
  tenderLot?: string | null;
  leadTime?: string | null;
  /** Client report 24 Dec 2026 P2-03: the general contractor who sent the tender. */
  generalContractor?: GeneralContractorRecord | null;
  plannedStartDate?: Date | null;
  plannedEndDate?: Date | null;
  paymentSchedule?: Array<{ label: string; percent: number }>;
  retentionPercent?: number;
  retentionMonths?: number;
  billToClientId?: string | null;
  billToSnapshot?: ClientSnapshotRecord | null;
  rejectedSignToken?: string | null;
  adminReplyMessage?: string | null;
  conversationMessages?: Array<{
    role: 'admin' | 'client';
    text: string;
    sentAt: Date | string;
  }>;
  createdAt: Date;
  updatedAt: Date;
}

type QuoteLineItemRecord = QuoteRecord['lineItems'][number];

type QuoteLineItemSource = Omit<QuoteLineItemRecord, 'productId'> & {
  productId?: mongoose.Types.ObjectId | string | null;
};

type QuoteRecordSource = Omit<QuoteRecord, '_id' | 'clientId' | 'invoiceId' | 'lineItems' | 'billToClientId'> & {
  _id: mongoose.Types.ObjectId | string;
  clientId: mongoose.Types.ObjectId | string;
  billToClientId?: mongoose.Types.ObjectId | string | null;
  invoiceId?: mongoose.Types.ObjectId | string | null;
  lineItems: QuoteLineItemSource[];
};

export type QuoteDetailRecord = QuoteRecord;

type CreateQuoteResult =
  | { kind: 'ok'; quote: QuoteRecord }
  | { kind: 'client-not-found' };

type UpdateQuoteResult =
  | { kind: 'ok'; quote: QuoteRecord }
  | { kind: 'not-found' }
  | { kind: 'locked' }
  | { kind: 'client-not-found' };

type UpdateQuoteStatusResult =
  | { kind: 'ok'; quote: QuoteRecord; from: QuoteStatus; to: QuoteStatus }
  | { kind: 'not-found' }
  | { kind: 'invalid-transition'; from: QuoteStatus; to: QuoteStatus };

type DuplicateQuoteResult =
  | { kind: 'ok'; quote: QuoteRecord; sourceQuoteId: string }
  | { kind: 'not-found' };

const EDITABLE_STATUSES: QuoteStatus[] = ['draft', 'sent', 'rejected'];

const ALLOWED_STATUS_TRANSITIONS: Record<QuoteStatus, QuoteStatus[]> = {
  draft: ['sent'],
  sent: ['accepted', 'refused', 'draft', 'rejected'],
  accepted: ['draft'],
  refused: ['draft'],
  rejected: ['sent'],
};

const QUOTE_NUMBER_PREFIX = 'DEV';
let ensureQuoteNumberIndexPromise: Promise<void> | null = null;

function getCurrentQuoteYear(): number {
  return new Date().getFullYear();
}

function getQuotePrefix(year: number): string {
  return `${QUOTE_NUMBER_PREFIX}-${year}-`;
}

function isValidObjectId(value: string): boolean {
  return mongoose.Types.ObjectId.isValid(value);
}

function isDuplicateKeyError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }

  return (error as { code?: number }).code === 11000;
}

function normalizeDate(value: Date | string | null | undefined): Date | null {
  if (!value) {
    return null;
  }

  const normalized = value instanceof Date ? value : new Date(value);
  return Number.isFinite(normalized.getTime()) ? normalized : null;
}

function stringifyObjectId(value: mongoose.Types.ObjectId | string | null | undefined): string | null {
  if (!value) {
    return null;
  }

  return String(value);
}

function toQuoteRecord(quote: QuoteRecordSource): QuoteRecord {
  return {
    ...quote,
    _id: String(quote._id),
    clientId: String(quote.clientId),
    invoiceId: stringifyObjectId(quote.invoiceId),
    billToClientId: stringifyObjectId(quote.billToClientId),
    globalDiscountPercent: quote.globalDiscountPercent ?? 0,
    globalDiscountExcludingTax: quote.globalDiscountExcludingTax ?? 0,
    lineItems: quote.lineItems.map((item) => ({
      productId: stringifyObjectId(item.productId),
      productImageUrl: item.productImageUrl ?? null,
      name: item.name,
      quantity: item.quantity,
      baseUnitPriceExcludingTax: item.baseUnitPriceExcludingTax,
      unitPriceExcludingTax: item.unitPriceExcludingTax,
      discountPercentage: item.discountPercentage,
      vatRate: item.vatRate,
      totalExcludingTaxBeforeDiscount: item.totalExcludingTaxBeforeDiscount,
      discountAmountExcludingTax: item.discountAmountExcludingTax,
      totalExcludingTax: item.totalExcludingTax,
      vatAmount: item.vatAmount,
      totalIncludingTax: item.totalIncludingTax,
      ...lineStructureOf(item),
    })),
  };
}

type LineStructureInput = {
  kind?: string | null;
  number?: string | null;
  level?: number | null;
  unit?: string | null;
  sourceRowId?: string | null;
  mention?: unknown;
  unitPriceExcludingTax?: number | null;
  baseUnitPriceExcludingTax?: number | null;
};

/** M04/B1: the structure fields of a quote line as stored / returned (missing kind → "item"). */
export function lineStructureOf(item: LineStructureInput) {
  // Client report 18 Dec 2026 B3: « PM » / « Inclus » stays only on an article without a price.
  const mention = lineMentionOf(item);
  return {
    ...(mention ? { mention } : {}),
    kind: normalizeQuoteLineKind(item.kind),
    number: typeof item.number === 'string' && item.number.trim() !== '' ? item.number.trim() : null,
    level: typeof item.level === 'number' && Number.isFinite(item.level) ? Math.min(6, Math.max(0, Math.trunc(item.level))) : 0,
    unit: typeof item.unit === 'string' && item.unit.trim() !== '' ? item.unit.trim() : null,
    sourceRowId: typeof item.sourceRowId === 'string' && item.sourceRowId ? item.sourceRowId : null,
  };
}

function getLatestStatusChangedAt(
  status: QuoteStatus,
  history?: QuoteStatusHistoryRecord[] | null,
  fallbacks?: { signedAt?: Date | string | null; updatedAt?: Date | string | null; date?: Date | string | null }
): Date | null {
  const matchedEntry = [...(history ?? [])].reverse().find((entry) => entry.to === status);
  const historyDate = normalizeDate(matchedEntry?.changedAt);

  if (historyDate) {
    return historyDate;
  }

  if (status === 'accepted') {
    const signedAt = normalizeDate(fallbacks?.signedAt);
    if (signedAt) {
      return signedAt;
    }
  }

  return normalizeDate(fallbacks?.updatedAt) ?? normalizeDate(fallbacks?.date);
}

/**
 * Once per process: drops the obsolete global unique index `quoteNumber_1` if an old database still
 * has it (it would block per-company numbering). Reads index metadata only, never scans quotes.
 * M01: the former whole-collection scan that silently renumbered duplicate quote numbers was
 * removed: numbers are allocated by the atomic per-company Counter, and historic duplicates are
 * reported by the backfill-company-id migration for a human decision instead of being rewritten.
 * Per-user/per-company unique indexes are declared on the Quote schema.
 */
async function ensureTenantScopedQuoteNumberIndex(): Promise<void> {
  if (ensureQuoteNumberIndexPromise) {
    await ensureQuoteNumberIndexPromise;
    return;
  }

  ensureQuoteNumberIndexPromise = (async () => {
    let indexes: Array<{ name?: string; unique?: boolean; key: Record<string, unknown> }> = [];
    try {
      indexes = (await Quote.collection.indexes()) as typeof indexes;
    } catch (error) {
      // Collection does not exist yet (fresh database): nothing to drop.
      if ((error as { codeName?: string })?.codeName === 'NamespaceNotFound') return;
      throw error;
    }

    const hasLegacyGlobalQuoteNumberUnique = indexes.some(
      (index) =>
        index.name === 'quoteNumber_1' &&
        index.unique === true &&
        index.key?.quoteNumber === 1 &&
        Object.keys(index.key).length === 1
    );

    if (hasLegacyGlobalQuoteNumberUnique) {
      await Quote.collection.dropIndex('quoteNumber_1');
    }
  })().catch((error) => {
    ensureQuoteNumberIndexPromise = null;
    throw error;
  });

  await ensureQuoteNumberIndexPromise;
}

/**
 * Highest DEV-<year>-NNN sequence already used by the company (records with its companyId, plus
 * legacy records of its members without companyId). Used ONLY by the self-heal below, never to
 * allocate numbers.
 */
async function getMaxExistingQuoteCounter(companyId: mongoose.Types.ObjectId, year: number): Promise<number> {
  const members = await resolveCompanyMemberUserIds({ userId: '', companyId });
  const prefix = getQuotePrefix(year);

  const rows = await Quote.aggregate<{ counter: number }>([
    {
      $match: {
        $or: [{ companyId }, { companyId: null, user: { $in: members } }],
        quoteNumber: { $regex: `^${prefix}\\d+$` },
      },
    },
    {
      $addFields: {
        counter: {
          $toInt: {
            $arrayElemAt: [{ $split: ['$quoteNumber', prefix] }, 1],
          },
        },
      },
    },
    { $sort: { counter: -1 } },
    { $limit: 1 },
    { $project: { _id: 0, counter: 1 } },
  ]);

  return rows[0]?.counter ?? 0;
}

/**
 * Keeps the legacy QuoteSequence row (owner + year) at least at the Counter value, so a rollback to
 * the pre-M01 allocator can never re-issue a number. The Counter stays the only source of truth.
 */
async function mirrorLegacyQuoteSequence(companyId: mongoose.Types.ObjectId, userId: string, year: number, sequence: number) {
  const ownerId = await resolveCompanyOwnerUserId({ userId, companyId });
  try {
    await QuoteSequence.updateOne(
      { user: ownerId, year },
      { $max: { lastCounter: sequence }, $setOnInsert: { companyId } },
      { upsert: true }
    );
  } catch (error) {
    if (!isDuplicateKeyError(error)) throw error;
    await QuoteSequence.updateOne({ user: ownerId, year }, { $max: { lastCounter: sequence } });
  }
}

/** Highest quote sequence of the company in `year` from the stored numbering fields (self-heal only). */
async function getMaxExistingQuoteSequenceField(companyId: mongoose.Types.ObjectId, year: number): Promise<number> {
  const scope = await loadTenantScope(companyId);
  const latest = await Quote.findOne(scopedFilter(scope, 'user', { quoteNumberYear: year, quoteNumberSequence: { $gt: 0 } }))
    .select('quoteNumberSequence')
    .sort({ quoteNumberSequence: -1 })
    .lean<{ quoteNumberSequence?: number | null } | null>();
  const sequence = latest?.quoteNumberSequence;
  return typeof sequence === 'number' && Number.isFinite(sequence) ? sequence : 0;
}

/**
 * Creates a quote with the next per-company number. M02/B5: rendered with the company's numbering
 * pattern (CompanySettings, default DEV-{YYYY}-{SEQ:3} = the legacy DEV-YYYY-NNN); the sequence comes
 * from the atomic Counter (key "quote:<year>" or "quote:all", never the pattern text), so a format
 * change continues the sequence. quoteNumberYear / quoteNumberSequence are stored as before and
 * quoteNumberPattern records the pattern used.
 * Self-heal (yearly policy): if the insert hits a duplicate number (a database whose counter was never
 * seeded by the backfill migration), the counter is raised once to the company's highest existing
 * sequence with ensureSequenceAtLeast and the insert is retried once. Numbers are never computed as
 * "max + 1". After the retry: NumberingConflictError (409).
 */
async function createQuoteWithNextNumber(params: {
  companyId: mongoose.Types.ObjectId;
  userId: string;
  build: (quoteNumber: string) => Record<string, unknown>;
}) {
  const year = getCurrentQuoteYear();
  // Free trial: the quotes quota (TrialLimitError → 402 "subscribe").
  await assertTrialCapacity(params.companyId, 'quotes');
  const config = await getNumberingConfig(params.companyId, 'quote');
  const key = counterKey('quote', config.pattern, config.resetPolicy, year);

  // M02/B7: a new quote enters the initial step of the company's active quote workflow (if any).
  const workflowFields = await initialWorkflowFields({ companyId: params.companyId, entity: 'quote', userId: params.userId });

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const sequence = await nextSequence({ companyId: params.companyId, key });
    const quoteNumber = renderNumber(config.pattern, { date: new Date(), seq: sequence, year });
    try {
      const created = await Quote.create({
        ...params.build(quoteNumber),
        ...workflowFields,
        quoteNumber,
        quoteNumberYear: year,
        quoteNumberSequence: sequence,
        quoteNumberPattern: config.pattern,
      });
      if (config.resetPolicy === 'yearly') {
        await mirrorLegacyQuoteSequence(params.companyId, params.userId, year, sequence);
      }
      await recordTrialUsage(params.companyId, 'quotes', String(created._id));
      return created;
    } catch (error) {
      if (!isDuplicateKeyError(error)) throw error;
      if (attempt === 1) throw new NumberingConflictError('quote');
      if (config.resetPolicy === 'yearly') {
        const maxExisting = Math.max(
          await getMaxExistingQuoteCounter(params.companyId, year),
          await getMaxExistingQuoteSequenceField(params.companyId, year)
        );
        await ensureSequenceAtLeast({ companyId: params.companyId, key, value: maxExisting });
      }
    }
  }

  throw new NumberingConflictError('quote');
}

/** Preview of the next quote number for the company (does not consume the counter). */
export const previewNextQuoteNumber = async (companyId: mongoose.Types.ObjectId | string): Promise<string> => {
  await ConnectDb();
  return previewNextNumber(companyId, 'quote', getCurrentQuoteYear());
};

export const listQuotes = async (
  scope: TenantScope,
  options: {
    status?: QuoteStatus | 'pending';
    search?: string;
    sort?: 'number_desc' | 'number_asc' | 'date' | 'amount';
    page?: number;
    limit?: number;
    clientId?: string;
    /** The quotes addressed to this contact or billed to it (360° profile). */
    contactId?: string;
    /** M02: custom-field conditions (lib/custom-fields/server.ts), combined with $and. */
    customFilters?: Record<string, unknown>[];
  }
): Promise<QuoteListResult> => {
  await ConnectDb();
  await ensureTenantScopedQuoteNumberIndex();

  const conditions: Record<string, unknown> = {};
  if (options.customFilters?.length) {
    conditions.$and = [...options.customFilters];
  }

  if (options.clientId && mongoose.Types.ObjectId.isValid(options.clientId)) {
    conditions.clientId = new mongoose.Types.ObjectId(options.clientId);
  }
  if (options.contactId && mongoose.Types.ObjectId.isValid(options.contactId)) {
    const contactId = new mongoose.Types.ObjectId(options.contactId);
    conditions.$and = [...((conditions.$and as unknown[] | undefined) ?? []), { $or: [{ clientId: contactId }, { billToClientId: contactId }] }];
  }

  if (options.status) {
    conditions.status =
      options.status === 'pending'
        ? { $in: ['draft', 'sent'] }
        : options.status === 'rejected'
        ? { $in: ['rejected', 'refused'] }
        : options.status;
  }

  if (options.search) {
    conditions.$or = [
      { quoteNumber: { $regex: escapeRegex(options.search), $options: 'i' } },
      { 'clientSnapshot.fullName': { $regex: escapeRegex(options.search), $options: 'i' } },
    ];
  }

  const query = quoteFilter(scope, conditions);

  const sortOptions: Record<string, 1 | -1> =
    options.sort === 'number_asc'
      ? { quoteNumberYear: 1, quoteNumberSequence: 1, createdAt: 1 }
      : options.sort === 'amount'
        ? { totalIncludingTax: -1 }
        : options.sort === 'date'
          ? { createdAt: -1 }
          : { quoteNumberYear: -1, quoteNumberSequence: -1, createdAt: -1 };
  const page = Math.max(1, options.page ?? 1);
  const limit = Math.max(1, Math.min(options.limit ?? 10, 100));

  const total = await Quote.countDocuments(query);
  const totalPages = Math.ceil(total / limit);
  const skip = (page - 1) * limit;

  const quotes = await Quote.find(query)
    .sort(sortOptions)
    .skip(skip)
    .limit(limit)
    .select('_id quoteNumber date status signedStatus convertedToInvoice invoiceId rejectionAcknowledgedAt signedAt updatedAt clientId clientSnapshot.fullName clientSnapshot.email totalExcludingTax totalVat totalIncludingTax statusHistory.to statusHistory.changedAt subject customFields workflowStep projectId vehicleId vehicleSnapshot.plate vehicleSnapshot.make vehicleSnapshot.model')
    .lean();

  const items = (quotes as (QuoteListQueryRecord & { subject?: string | null })[]).map((quote) => {
    const normalizedStatus = quote.status === 'refused' ? 'rejected' : quote.status;

    return {
    _id: String(quote._id),
    quoteNumber: quote.quoteNumber,
    date: quote.date,
    status: normalizedStatus,
    signedStatus: quote.signedStatus ?? 'not_signed',
    convertedToInvoice: Boolean(quote.convertedToInvoice),
    invoiceId: quote.invoiceId ? String(quote.invoiceId) : null,
    rejectionAcknowledgedAt: quote.rejectionAcknowledgedAt ?? null,
    statusChangedAt: getLatestStatusChangedAt(normalizedStatus, quote.statusHistory, {
      signedAt: quote.signedAt,
      updatedAt: quote.updatedAt,
      date: quote.date,
    }),
    totalExcludingTax: Math.max(0, Math.round(quote.totalExcludingTax ?? 0)),
    totalVat: Math.max(0, Math.round(quote.totalVat ?? 0)),
    totalIncludingTax: quote.totalIncludingTax,
    clientId: String(quote.clientId),
    subject: (quote as { subject?: string | null }).subject ?? null,
    // M02: additive list fields (custom columns, workflow step column).
    customFields: (quote as { customFields?: Record<string, unknown> | null }).customFields ?? {},
    workflowStep: (quote as { workflowStep?: string | null }).workflowStep ?? null,
    clientSnapshot: {
      fullName: quote.clientSnapshot.fullName,
      email: quote.clientSnapshot.email ?? null,
    },
    // Garage report 18 Dec 2026 (RG6): the vehicle of the quote in the list.
    vehicleId: (quote as { vehicleId?: unknown }).vehicleId ? String((quote as { vehicleId?: unknown }).vehicleId) : null,
    // Garage browser re-test 19 Dec 2026: the order the quote was made for (the list opens it instead of « create »).
    projectId: (quote as { projectId?: unknown }).projectId ? String((quote as { projectId?: unknown }).projectId) : null,
    vehicleSnapshot: (() => {
      const snapshot = (quote as { vehicleSnapshot?: { plate?: string | null; make?: string | null; model?: string | null } | null }).vehicleSnapshot;
      return snapshot?.plate ? { plate: snapshot.plate, make: snapshot.make ?? null, model: snapshot.model ?? null } : null;
    })(),
  };
  });

  return {
    items,
    total,
    page,
    limit,
    totalPages,
  };
};

/** Client report 24 Dec 2026 P2-08: a quote accepted, signed, invoiced or filed in a project is never deleted. */
export type QuoteDeleteLock = 'accepted' | 'signed' | 'invoiced' | 'project';

export function quoteDeleteLock(quote: { status?: string | null; signedStatus?: string | null; signedAt?: unknown; invoiceId?: unknown; projectId?: unknown }): QuoteDeleteLock | null {
  if (quote.invoiceId) return 'invoiced';
  if (quote.projectId) return 'project';
  if (quote.signedAt || quote.signedStatus === 'signed') return 'signed';
  return quote.status === 'accepted' ? 'accepted' : null;
}

export const deleteQuoteById = async (scope: TenantScope, quoteId: string): Promise<QuoteDeleteRecord | { locked: QuoteDeleteLock } | null> => {
  await ConnectDb();

  if (!isValidObjectId(quoteId)) {
    return null;
  }

  const filter = quoteFilter(scope, { _id: quoteId });
  const quote = await Quote.findOne(filter).select('_id quoteNumber status signedStatus signedAt invoiceId projectId').lean<{ _id: unknown; quoteNumber: string; status?: string; signedStatus?: string; signedAt?: Date | null; invoiceId?: unknown; projectId?: unknown } | null>();
  if (!quote) return null;
  const locked = quoteDeleteLock(quote);
  if (locked) return { locked };
  // Only the version that was checked (a client may sign in between).
  const deleted = await Quote.findOneAndDelete({ ...filter, status: quote.status, invoiceId: quote.invoiceId ?? null, projectId: quote.projectId ?? null }).select('_id').lean();
  if (!deleted) return { locked: 'accepted' };
  return { _id: String(quote._id), quoteNumber: quote.quoteNumber };
};

export const getQuoteById = async (scope: TenantScope, quoteId: string): Promise<QuoteDetailRecord | null> => {
  await ConnectDb();

  if (!isValidObjectId(quoteId)) {
    return null;
  }

  const quote = await Quote.findOne(quoteFilter(scope, { _id: quoteId })).lean();
  return quote ? toQuoteRecord(quote as QuoteRecordSource) : null;
};

/** v3 I14 / C6 / I23: the optional terms of a create / update payload (only the keys that were sent). */
/**
 * Client report 17 Dec 2026 B3/B4: the totals stored on a quote, overall discount included (percent and amount).
 * Without one (0 %) the stored totals are exactly the sums of the lines, as before.
 */
export function totalsForStorage(computedLines: Parameters<typeof computeQuoteTotalsFromComputedLines>[0], globalDiscountPercent: unknown) {
  const totals = computeQuoteTotalsFromComputedLines(computedLines, globalDiscountPercent);
  return {
    totalExcludingTaxBeforeDiscount: totals.totalExcludingTaxBeforeDiscount,
    totalDiscountExcludingTax: totals.totalDiscountExcludingTax,
    totalExcludingTax: totals.totalExcludingTax,
    totalVat: totals.totalVat,
    totalIncludingTax: totals.totalIncludingTax,
    globalDiscountPercent: totals.globalDiscountPercent,
    globalDiscountExcludingTax: totals.globalDiscountExcludingTax,
  };
}

/**
 * Client list 23 Dec 2026 §2: a draft saved before the VAT was rounded once per rate takes the current amounts when it
 * leaves the company, so the PDF, the e-mail, the signing page and the invoice all show the same total.
 */
export async function refreshDraftTotals(scope: TenantScope, quoteId: string): Promise<void> {
  if (!isValidObjectId(quoteId)) return;
  const quote = await Quote.findOne(quoteFilter(scope, { _id: quoteId, status: 'draft' }));
  if (!quote) return;
  applyCurrentTotals(quote);
  if (quote.isModified()) await quote.save();
}

function applyCurrentTotals(quote: { lineItems: unknown; get: (path: string) => unknown; set: (path: string, value: unknown) => unknown }) {
  const lines = (quote.lineItems as Array<Parameters<typeof computeQuoteLine>[0]>).map((item) =>
    computeQuoteLine({
      kind: item.kind,
      quantity: item.quantity,
      unitPriceExcludingTax: item.unitPriceExcludingTax,
      baseUnitPriceExcludingTax: item.baseUnitPriceExcludingTax,
      discountPercentage: item.discountPercentage,
      vatRate: item.vatRate,
    })
  );
  const totals = totalsForStorage(lines, quote.get('globalDiscountPercent') ?? 0);
  // Only the rounding of the VAT: a total that differs otherwise is left to the editor.
  if (totals.totalExcludingTax !== quote.get('totalExcludingTax')) return;
  quote.set('totalVat', totals.totalVat);
  quote.set('totalIncludingTax', totals.totalIncludingTax);
}

function quoteTermsOf(payload: Partial<CreateQuoteDTO>): Record<string, unknown> {
  const terms: Record<string, unknown> = {};
  if (payload.tenderReference !== undefined) terms.tenderReference = payload.tenderReference ?? null;
  if (payload.tenderLot !== undefined) terms.tenderLot = payload.tenderLot ?? null;
  if (payload.leadTime !== undefined) terms.leadTime = payload.leadTime ?? null;
  if (payload.siteAddress !== undefined) terms.siteAddress = payload.siteAddress ?? null;
  if (payload.plannedStartDate !== undefined) terms.plannedStartDate = payload.plannedStartDate ?? null;
  if (payload.plannedEndDate !== undefined) terms.plannedEndDate = payload.plannedEndDate ?? null;
  if (payload.paymentSchedule !== undefined) terms.paymentSchedule = payload.paymentSchedule.map((step) => ({ label: step.label ?? '', percent: step.percent, ...(step.type ? { type: step.type } : {}) }));
  if (payload.retentionPercent !== undefined) terms.retentionPercent = normaliseRetentionPercent(payload.retentionPercent);
  if (payload.retentionMonths !== undefined) terms.retentionMonths = payload.retentionMonths;
  return terms;
}

/**
 * v3 I22: the bill-to contact of a quote. null / the client itself → null (the client is billed); another contact
 * of the company → its id and snapshot; unknown → 'not-found'.
 */
async function resolveBillTo(
  scope: TenantScope,
  clientId: string,
  billToClientId: string | null | undefined
): Promise<{ clientId: mongoose.Types.ObjectId; snapshot: ClientSnapshotRecord } | null | 'not-found'> {
  if (!billToClientId || billToClientId === clientId) return null;
  const snapshot = await getClientSnapshot(scope, billToClientId);
  if (!snapshot) return 'not-found';
  return { clientId: new mongoose.Types.ObjectId(billToClientId), snapshot };
}

async function getClientSnapshot(scope: TenantScope, clientId: string): Promise<ClientSnapshotRecord | null> {
  if (!isValidObjectId(clientId)) {
    return null;
  }
  const client = await Client.findOne(scopedFilter(scope, 'user', { _id: clientId })).lean();
  if (!client) {
    return null;
  }

  const c = client as {
    fullName: string;
    email?: string | null;
    phone?: string | null;
    address?: string | null;
    addressDetails?: AddressDetails | null;
    companyName?: string | null;
    vatNumber?: string | null;
  };

  return {
    fullName: c.fullName,
    email: c.email ?? null,
    phone: c.phone ?? null,
    address: c.address ?? null,
    addressDetails: c.addressDetails ?? null,
    companyName: c.companyName ?? null,
    vatNumber: c.vatNumber ?? null,
  };
}

export const createQuote = async (
  userId: string,
  payload: CreateQuoteDTO,
  /** Company scope for the client lookup (TenantScope; legacy user-id scopes are converted). */
  clientScope: TenantScope | UserScope = userId,
  /** M01: the session's companyId (falls back to the creator's company). */
  companyId?: string | null,
  /** M04/B5: server-side links (never from the request body): the source tender and the project. */
  links?: {
    tenderDocumentId?: mongoose.Types.ObjectId | null;
    projectId?: mongoose.Types.ObjectId | null;
    generalContractor?: GeneralContractorRecord | null;
    /** The offer was accepted before the quote was made: the quote is born accepted, on that date (P2-03). */
    acceptedAt?: Date | null;
  }
): Promise<CreateQuoteResult> => {
  await ConnectDb();
  await ensureTenantScopedQuoteNumberIndex();

  const scope = await toQuoteTenantScope(clientScope, companyId);
  if (!scope) {
    return { kind: 'client-not-found' };
  }

  const clientSnapshot = await getClientSnapshot(scope, payload.clientId);
  if (!clientSnapshot) {
    return { kind: 'client-not-found' };
  }

  const computedLines = payload.lineItems.map((item) =>
    computeQuoteLine({
      kind: item.kind,
      quantity: item.quantity,
      unitPriceExcludingTax: item.unitPriceExcludingTax,
      baseUnitPriceExcludingTax: item.baseUnitPriceExcludingTax,
      discountPercentage: item.discountPercentage,
      vatRate: item.vatRate,
    })
  );

  const lineItems = payload.lineItems.map((item, index) => ({
    productId: item.productId ?? null,
    productImageUrl: item.productImageUrl ?? null,
    name: item.name,
    ...computedLines[index],
    ...lineStructureOf(item),
  }));

  // Client report 17 Dec 2026 B3/B4: the overall discount applies after the line discounts.
  const totals = totalsForStorage(computedLines, payload.globalDiscountPercent ?? 0);
  const quoteCompanyId = scope.companyId;
  const billTo = await resolveBillTo(scope, payload.clientId, payload.billToClientId);
  if (billTo === 'not-found') {
    return { kind: 'client-not-found' };
  }

  const created = await createQuoteWithNextNumber({
    companyId: quoteCompanyId,
    userId,
    build: (quoteNumber) => ({
        user: userId,
        companyId: quoteCompanyId,
        quoteNumber,
        date: payload.date ?? new Date(),
        status: links?.acceptedAt ? 'accepted' : 'draft',
        clientId: payload.clientId,
        clientSnapshot,
        lineItems,
        ...totals,
        notes: payload.notes ?? null,
        paymentTerms: payload.paymentTerms ?? null,
        validityDays: payload.validityDays ?? 30,
        subject: payload.subject ?? null,
        ...quoteTermsOf(payload),
        billToClientId: billTo ? billTo.clientId : null,
        billToSnapshot: billTo ? billTo.snapshot : null,
        statusHistory: links?.acceptedAt
          ? [{ to: 'draft', changedAt: new Date() }, { from: 'draft', to: 'accepted', changedAt: links.acceptedAt }]
          : [{ to: 'draft', changedAt: new Date() }],
        ...(links?.generalContractor ? { generalContractor: links.generalContractor } : {}),
        customFields: payload.customFields ?? {},
        ...(links?.tenderDocumentId ? { tenderDocumentId: links.tenderDocumentId } : {}),
        ...(links?.projectId ? { projectId: links.projectId } : {}),
    }),
  });

  return {
    kind: 'ok',
    quote: toQuoteRecord(created.toObject() as QuoteRecordSource),
  };
};

export const updateQuoteById = async (
  scope: TenantScope,
  quoteId: string,
  payload: UpdateQuoteDTO
): Promise<UpdateQuoteResult> => {
  await ConnectDb();

  if (!isValidObjectId(quoteId)) {
    return { kind: 'not-found' };
  }

  const quote = await Quote.findOne(quoteFilter(scope, { _id: quoteId }));
  if (!quote) {
    return { kind: 'not-found' };
  }

  const status = quote.status as QuoteStatus;
  if (!EDITABLE_STATUSES.includes(status)) {
    return { kind: 'locked' };
  }

  if (payload.clientId && payload.clientId !== String(quote.clientId)) {
    const clientSnapshot = await getClientSnapshot(scope, payload.clientId);
    if (!clientSnapshot) {
      return { kind: 'client-not-found' };
    }

    quote.clientId = new mongoose.Types.ObjectId(payload.clientId);
    quote.clientSnapshot = clientSnapshot;
  }

  if (payload.date) {
    quote.date = payload.date;
  }

  if (payload.notes !== undefined) {
    quote.notes = payload.notes;
  }

  if (payload.paymentTerms !== undefined) {
    quote.paymentTerms = payload.paymentTerms;
  }

  if (payload.validityDays !== undefined) {
    quote.validityDays = payload.validityDays;
  }

  if (payload.subject !== undefined) {
    quote.subject = payload.subject;
  }

  for (const [key, value] of Object.entries(quoteTermsOf(payload))) {
    quote.set(key, value);
  }

  if (payload.billToClientId !== undefined || (payload.clientId && payload.clientId !== String(quote.clientId))) {
    const requested = payload.billToClientId !== undefined ? payload.billToClientId : quote.billToClientId ? String(quote.billToClientId) : null;
    const billTo = await resolveBillTo(scope, String(quote.clientId), requested);
    if (billTo === 'not-found') {
      return { kind: 'client-not-found' };
    }
    quote.billToClientId = billTo ? billTo.clientId : null;
    quote.billToSnapshot = billTo ? billTo.snapshot : null;
  }

  if (payload.customFields !== undefined) {
    // Mixed field: assign the whole object and mark it modified (M02 pitfall).
    quote.set('customFields', payload.customFields);
    quote.markModified('customFields');
  }

  if (payload.lineItems || payload.globalDiscountPercent !== undefined) {
    // Client report 17 Dec 2026 B3/B4: a new overall discount (or new lines) recomputes the totals.
    const globalDiscountPercent = payload.globalDiscountPercent !== undefined ? payload.globalDiscountPercent : (quote.get('globalDiscountPercent') as number | undefined) ?? 0;
    const lineInputs = payload.lineItems ?? (quote.lineItems as unknown as Array<Parameters<typeof computeQuoteLine>[0] & { productId?: unknown; productImageUrl?: string | null; name: string; number?: string | null; level?: number | null; unit?: string | null; sourceRowId?: string | null }>);
    const computedLines = lineInputs.map((item) =>
      computeQuoteLine({
        kind: item.kind,
        quantity: item.quantity,
        unitPriceExcludingTax: item.unitPriceExcludingTax,
        baseUnitPriceExcludingTax: item.baseUnitPriceExcludingTax,
        discountPercentage: item.discountPercentage,
        vatRate: item.vatRate,
      })
    );

    if (payload.lineItems) {
      quote.set(
        'lineItems',
        payload.lineItems.map((item, index) => ({
          productId: item.productId ?? null,
          productImageUrl: item.productImageUrl ?? null,
          name: item.name,
          ...computedLines[index],
          ...lineStructureOf(item),
        }))
      );
    }

    const totals = totalsForStorage(computedLines, globalDiscountPercent);
    quote.totalExcludingTaxBeforeDiscount = totals.totalExcludingTaxBeforeDiscount;
    quote.totalDiscountExcludingTax = totals.totalDiscountExcludingTax;
    quote.totalExcludingTax = totals.totalExcludingTax;
    quote.totalVat = totals.totalVat;
    quote.totalIncludingTax = totals.totalIncludingTax;
    quote.set('globalDiscountPercent', totals.globalDiscountPercent);
    quote.set('globalDiscountExcludingTax', totals.globalDiscountExcludingTax);
  }

  await quote.save();

  return {
    kind: 'ok',
    quote: toQuoteRecord(quote.toObject() as QuoteRecordSource),
  };
};

export const updateQuoteStatusById = async (
  scope: TenantScope,
  quoteId: string,
  payload: UpdateQuoteStatusDTO
): Promise<UpdateQuoteStatusResult> => {
  await ConnectDb();

  if (!isValidObjectId(quoteId)) {
    return { kind: 'not-found' };
  }

  const quote = await Quote.findOne(quoteFilter(scope, { _id: quoteId }));
  if (!quote) {
    return { kind: 'not-found' };
  }

  const from = quote.status as QuoteStatus;
  const to = payload.to;
  const allowedTransitions = ALLOWED_STATUS_TRANSITIONS[from] ?? [];

  if (!allowedTransitions.includes(to)) {
    return { kind: 'invalid-transition', from, to };
  }

  if (from === 'draft') applyCurrentTotals(quote);
  quote.status = to;
  quote.statusHistory.push({ from, to, changedAt: new Date() });
  await quote.save();

  return {
    kind: 'ok',
    quote: toQuoteRecord(quote.toObject() as QuoteRecordSource),
    from,
    to,
  };
};

/** Construction terms a duplicated quote keeps from its source (absent fields are left to the model defaults). */
function duplicatedTermsOf(source: Record<string, unknown>): Record<string, unknown> {
  const terms: Record<string, unknown> = {};
  if (typeof source.tenderReference === 'string' && source.tenderReference.trim()) terms.tenderReference = source.tenderReference;
  if (typeof source.tenderLot === 'string' && source.tenderLot.trim()) terms.tenderLot = source.tenderLot;
  if (typeof source.leadTime === 'string' && source.leadTime.trim()) terms.leadTime = source.leadTime;
  if (typeof source.siteAddress === 'string' && source.siteAddress.trim()) terms.siteAddress = source.siteAddress;
  if (Array.isArray(source.paymentSchedule) && source.paymentSchedule.length > 0) {
    terms.paymentSchedule = (source.paymentSchedule as Array<{ label?: unknown; percent?: unknown }>)
      .filter((line) => typeof line.percent === 'number')
      .map((line) => ({ label: typeof line.label === 'string' ? line.label : '', percent: line.percent as number }));
  }
  if (typeof source.retentionPercent === 'number') terms.retentionPercent = source.retentionPercent;
  if (typeof source.retentionMonths === 'number') terms.retentionMonths = source.retentionMonths;
  if (source.billToClientId) {
    terms.billToClientId = source.billToClientId;
    terms.billToSnapshot = source.billToSnapshot ?? null;
  }
  return terms;
}

export const duplicateQuoteById = async (
  /** TenantScope (preferred); a legacy user-id scope is converted with `companyId`. */
  scopeOrUsers: TenantScope | UserScope,
  quoteId: string,
  ownerUserId?: string,
  /** M01: the session's companyId (falls back to the new owner's company). */
  companyId?: string | null
): Promise<DuplicateQuoteResult> => {
  await ConnectDb();
  await ensureTenantScopedQuoteNumberIndex();

  if (!isValidObjectId(quoteId)) {
    return { kind: 'not-found' };
  }

  const scope = await toQuoteTenantScope(scopeOrUsers, companyId);
  if (!scope) {
    return { kind: 'not-found' };
  }

  const sourceQuote = await Quote.findOne(quoteFilter(scope, { _id: quoteId })).lean();
  if (!sourceQuote) {
    return { kind: 'not-found' };
  }

  const sourceQuoteRecord = toQuoteRecord(sourceQuote as QuoteRecordSource);
  const nextOwnerId =
    ownerUserId ??
    (isTenantScope(scopeOrUsers)
      ? String((sourceQuote as { user: mongoose.Types.ObjectId | string }).user)
      : Array.isArray(scopeOrUsers)
        ? scopeOrUsers[0]
        : scopeOrUsers);

  const lineItems = sourceQuoteRecord.lineItems.map((item) => {
    const computed = computeQuoteLine({
      kind: item.kind,
      quantity: item.quantity,
      unitPriceExcludingTax: item.unitPriceExcludingTax,
      baseUnitPriceExcludingTax: item.baseUnitPriceExcludingTax ?? item.unitPriceExcludingTax,
      discountPercentage: item.discountPercentage ?? 0,
      vatRate: item.vatRate,
    });

    return {
      productId: item.productId ?? null,
      productImageUrl: item.productImageUrl ?? null,
      name: item.name,
      ...computed,
      ...lineStructureOf(item),
    };
  });

  // lineItems already contain freshly computed values from above; the copy keeps the overall discount (client
  // report 17 Dec 2026 B3/B4).
  const totals = totalsForStorage(lineItems, sourceQuoteRecord.globalDiscountPercent ?? 0);
  // The copy belongs to the source quote's company (the caller's scope), never to request input.
  const duplicateCompanyId = scope.companyId;

  const created = await createQuoteWithNextNumber({
    companyId: duplicateCompanyId,
    userId: nextOwnerId,
    build: (quoteNumber) => ({
        user: nextOwnerId,
        companyId: duplicateCompanyId,
        quoteNumber,
        date: new Date(),
        status: 'draft',
        clientId: sourceQuoteRecord.clientId,
        clientSnapshot: sourceQuoteRecord.clientSnapshot,
        lineItems,
        ...totals,
        notes: sourceQuoteRecord.notes ?? null,
        paymentTerms: sourceQuoteRecord.paymentTerms ?? null,
        validityDays: sourceQuoteRecord.validityDays ?? 30,
        subject: sourceQuoteRecord.subject ?? null,
        // Browser test 17 Dec 2026: the copy keeps the construction terms of the source (site, payment schedule,
        // retention, « Facturer à »), so a revised quote still carries the schedule into the project (client report B5).
        ...duplicatedTermsOf(sourceQuote as Record<string, unknown>),
        statusHistory: [{ to: 'draft', changedAt: new Date() }],
        convertedToInvoice: false,
        invoiceId: null,
    }),
  });

  return {
    kind: 'ok',
    quote: toQuoteRecord(created.toObject() as QuoteRecordSource),
    sourceQuoteId: quoteId,
  };
};
