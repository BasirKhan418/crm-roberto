import type mongoose from 'mongoose';

import Invoice from '@/db/models/Invoice';
import { resolveRecordCompanyId } from '@/db/repository/company-owner';
import { getNumberingConfig, previewNextNumber } from '@/db/repository/company-settings';
import { ensureSequenceAtLeast, nextSequence, peekSequence } from '@/db/repository/counter';
import { assertTrialCapacity, companyTrialPhase, isUnderTrialRules, recordTrialUsage } from '@/db/repository/trial';
import { initialWorkflowFields } from '@/db/repository/workflow';
import { loadTenantScope } from '@/lib/company-scope';
import { counterKey, renderNumber, type ResetPolicy } from '@/lib/numbering/pattern';
import { scopedFilter, TenantContextError } from '@/lib/tenant';

type IdLike = string | mongoose.Types.ObjectId;

const INVOICE_PREFIX = 'FAC';
const LEGACY_INVOICE_PREFIXES = ['FAC', 'INV'];
const INVOICE_NUMBER_REGEX = /^(FAC|INV)-(\d{4})-(\d+)$/i;

export interface ParsedInvoiceNumber {
  year: number;
  sequence: number;
  canonical: string;
}

export function formatCanonicalInvoiceNumber(year: number, sequence: number): string {
  const normalizedSequence = Math.max(1, Math.round(sequence));
  const width = Math.max(3, String(normalizedSequence).length);
  return `${INVOICE_PREFIX}-${year}-${String(normalizedSequence).padStart(width, '0')}`;
}

export function parseInvoiceNumber(input: string | null | undefined): ParsedInvoiceNumber | null {
  if (!input) {
    return null;
  }

  const normalized = input.trim().toUpperCase();
  const match = INVOICE_NUMBER_REGEX.exec(normalized);
  if (!match) {
    return null;
  }

  const [, prefix, yearRaw, sequenceRaw] = match;
  if (!LEGACY_INVOICE_PREFIXES.includes(prefix)) {
    return null;
  }

  const year = Number.parseInt(yearRaw, 10);
  const sequence = Number.parseInt(sequenceRaw, 10);

  if (!Number.isFinite(year) || !Number.isFinite(sequence) || sequence <= 0) {
    return null;
  }

  return {
    year,
    sequence,
    canonical: formatCanonicalInvoiceNumber(year, sequence),
  };
}

/**
 * Free trial: invoices get their own TEST series (TEST-YYYY-NNN, Counter "test:invoice:<year>"), flagged
 * isTestDocument, so the company's real legal series starts untouched at its first paid invoice and the trial
 * invoices stay identifiable for good.
 */
export const TEST_INVOICE_NUMBERING_PATTERN = 'TEST-{YYYY}-{SEQ:3}';
export function testInvoiceCounterKey(year: number): string {
  return `test:invoice:${year}`;
}

/** True when the company's new invoices go to the TEST series (trial running or expired, not converted). */
export async function usesTestInvoiceSeries(companyId: IdLike): Promise<boolean> {
  return isUnderTrialRules(await companyTrialPhase(companyId));
}

async function invoiceNumbering(companyId: mongoose.Types.ObjectId, year: number): Promise<{ pattern: string; resetPolicy: ResetPolicy; key: string; test: boolean }> {
  if (await usesTestInvoiceSeries(companyId)) {
    return { pattern: TEST_INVOICE_NUMBERING_PATTERN, resetPolicy: 'yearly', key: testInvoiceCounterKey(year), test: true };
  }
  const config = await getNumberingConfig(companyId, 'invoice');
  return { pattern: config.pattern, resetPolicy: config.resetPolicy, key: counterKey('invoice', config.pattern, config.resetPolicy, year), test: false };
}

/** Counter key of the per-company invoice sequence for a year (default "yearly" policy). */
export function invoiceCounterKey(year: number): string {
  return `invoice:${year}`;
}

/**
 * M02/B5: raised when a number could not be allocated after the retries (routes answer 409).
 */
export class NumberingConflictError extends Error {
  readonly code = 'numbering.conflict';
  constructor(docType: 'quote' | 'invoice') {
    super(`Could not allocate a unique ${docType} number`);
    this.name = 'NumberingConflictError';
  }
}

export function isNumberingConflictError(error: unknown): error is NumberingConflictError {
  return error instanceof NumberingConflictError || (error as { name?: unknown })?.name === 'NumberingConflictError';
}

/**
 * Preview of the next invoice number of the company for `year` (peekSequence + 1), rendered with the
 * company's numbering pattern (M02/B5). Never consumes a number: two previews return the same value.
 */
export async function previewNextInvoiceNumber(companyId: IdLike, year: number): Promise<string> {
  if (await usesTestInvoiceSeries(companyId)) {
    const date = year === new Date().getFullYear() ? new Date() : new Date(year, 0, 1);
    const current = await peekSequence({ companyId, key: testInvoiceCounterKey(year) });
    return renderNumber(TEST_INVOICE_NUMBERING_PATTERN, { date, seq: current + 1, year });
  }
  return previewNextNumber(companyId, 'invoice', year);
}

/** Highest invoice sequence already used by the company in `year` (self-heal only, see below). */
async function getMaxExistingInvoiceSequence(companyId: mongoose.Types.ObjectId, year: number, test = false): Promise<number> {
  const scope = await loadTenantScope(companyId);
  // The TEST series (trial) and the real series never heal each other.
  const latest = await Invoice.findOne(
    scopedFilter(scope, 'userId', { invoiceNumberYear: year, invoiceNumberSequence: { $gt: 0 }, isTestDocument: test ? true : { $ne: true } })
  )
    .select('invoiceNumberSequence')
    .sort({ invoiceNumberSequence: -1 })
    .lean<{ invoiceNumberSequence?: number | null } | null>();
  const sequence = latest?.invoiceNumberSequence;
  return typeof sequence === 'number' && Number.isFinite(sequence) ? sequence : 0;
}

/**
 * Creates an invoice with the next number of its company, unique and continuous per company (legal
 * requirement). M02/B5: the number is rendered with the company's numbering pattern
 * (CompanySettings, default FAC-{YYYY}-{SEQ:3} = the legacy FAC-YYYY-NNN) from the atomic Counter
 * (key from lib/numbering/pattern.ts counterKey: "invoice:<year>" or "invoice:all", never the pattern
 * text), so concurrent creations by any member never share or skip a number and a format change
 * continues the sequence. invoiceNumberYear / invoiceNumberSequence are stored as before (numbering
 * year, counter value) and invoiceNumberPattern records the pattern used (the number is never re-parsed).
 *
 * The company comes from `companyId` (session or parent record) or, when absent, from the creating
 * user (`userId`). The payload's companyId is always set to that company.
 *
 * Self-heal (yearly policy): if the insert hits a duplicate number (a database whose counter was never
 * seeded, e.g. invoices created before M01), the counter is raised to the highest sequence already used
 * by the company that year (ensureSequenceAtLeast) and the allocation is retried. The failed number was
 * already taken, so no gap is created. After the retries: NumberingConflictError (409).
 */
export async function createInvoiceWithUniqueNumber(params: {
  companyId?: IdLike | null;
  /** Creator, used to resolve the company when companyId is absent. */
  userId?: IdLike | null;
  year: number;
  payloadFactory: (invoiceNumber: string) => Record<string, unknown>;
  /**
   * M07/B5 (additive): allocate and create inside this transaction (project billing issues the invoice, updates the
   * work items and the schedule atomically; an aborted transaction gives the number back, so the series has no gap).
   * A duplicate number aborts the transaction, so there is no in-transaction retry: NumberingConflictError is thrown
   * and the caller runs healInvoiceSequence() outside the transaction, then retries the whole transaction once.
   */
  session?: mongoose.ClientSession | null;
}) {
  const companyId = await resolveRecordCompanyId({ companyId: params.companyId, userId: params.userId });
  if (!companyId) {
    throw new TenantContextError('Company context missing for invoice numbering');
  }

  // Free trial: the invoices quota (TrialLimitError → 402 "subscribe"; credit notes are not counted).
  await assertTrialCapacity(companyId, 'invoices');
  const config = await invoiceNumbering(companyId, params.year);
  const key = config.key;
  const testFields = config.test ? { isTestDocument: true } : {};
  const now = new Date();
  const renderDate = now.getFullYear() === params.year ? now : new Date(params.year, 0, 1);
  const maxAttempts = 3;
  // M02/B7: a new invoice enters the initial step of the company's active invoice workflow (if any).
  const workflowFields = await initialWorkflowFields({ companyId, entity: 'invoice', userId: params.userId });

  if (params.session) {
    const session = params.session;
    const sequence = await nextSequence({ companyId, key, session });
    const invoiceNumber = renderNumber(config.pattern, { date: renderDate, seq: sequence, year: params.year });
    const payload = {
      ...params.payloadFactory(invoiceNumber),
      ...workflowFields,
      companyId,
      invoiceNumber,
      invoiceNumberYear: params.year,
      invoiceNumberSequence: sequence,
      invoiceNumberPattern: config.pattern,
      ...testFields,
    };
    try {
      const [created] = await Invoice.create([payload], { session });
      await recordTrialUsage(companyId, 'invoices', String(created._id));
      return created;
    } catch (creationError) {
      if (isInvoiceNumberDuplicateError(creationError)) throw new NumberingConflictError('invoice');
      throw creationError;
    }
  }

  // Client report 18 Dec 2026 (I8, continuous numbering): the number and the invoice are written in ONE transaction.
  // When the insert fails for any reason (validation, a unique index of the caller, a crash), the transaction is
  // aborted and the counter goes back: no number is ever used without its invoice. This covers every caller that
  // numbers at once (recurring invoices, garage additional work and claims).
  const { inTransaction } = await import('@/lib/materials/stock-ledger');
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      const created = await inTransaction(async (session) => {
        const sequence = await nextSequence({ companyId, key, session });
        const invoiceNumber = renderNumber(config.pattern, { date: renderDate, seq: sequence, year: params.year });
        const payload = {
          ...params.payloadFactory(invoiceNumber),
          ...workflowFields,
          companyId,
          invoiceNumber,
          invoiceNumberYear: params.year,
          invoiceNumberSequence: sequence,
          invoiceNumberPattern: config.pattern,
          ...testFields,
        };
        const [doc] = await Invoice.create([payload], { session });
        return doc;
      });
      await recordTrialUsage(companyId, 'invoices', String(created._id));
      return created;
    } catch (creationError) {
      if (!isInvoiceNumberDuplicateError(creationError)) {
        throw creationError;
      }
      if (attempt === maxAttempts - 1) {
        throw new NumberingConflictError('invoice');
      }
      if (config.resetPolicy === 'yearly') {
        const maxExisting = await getMaxExistingInvoiceSequence(companyId, params.year, config.test);
        await ensureSequenceAtLeast({ companyId, key, value: maxExisting });
      }
    }
  }

  throw new NumberingConflictError('invoice');
}

/**
 * M07/B5: the self-heal of createInvoiceWithUniqueNumber, for callers that allocate inside a transaction (run it
 * OUTSIDE the transaction after a NumberingConflictError, then retry once). Raises the yearly counter to the highest
 * sequence the company already used that year; a "never" reset policy has nothing to heal.
 */
export async function healInvoiceSequence(params: { companyId: IdLike; year: number }): Promise<void> {
  const companyId = await resolveRecordCompanyId({ companyId: params.companyId });
  if (!companyId) return;
  const config = await invoiceNumbering(companyId, params.year);
  if (config.resetPolicy !== 'yearly') return;
  await ensureSequenceAtLeast({ companyId, key: config.key, value: await getMaxExistingInvoiceSequence(companyId, params.year, config.test) });
}

type DuplicateKeyErrorLike = {
  code?: unknown;
  keyPattern?: Record<string, unknown> | null;
  keyValue?: Record<string, unknown> | null;
  message?: unknown;
};

export function isInvoiceNumberDuplicateError(error: unknown): boolean {
  const duplicateError = error as DuplicateKeyErrorLike;
  const message = typeof duplicateError?.message === 'string' ? duplicateError.message : '';

  if (duplicateError?.code === 11000) {
    return Boolean(
      (duplicateError.keyPattern && 'invoiceNumber' in duplicateError.keyPattern) ||
        (duplicateError.keyPattern && 'invoiceNumberYear' in duplicateError.keyPattern) ||
        (duplicateError.keyPattern && 'invoiceNumberSequence' in duplicateError.keyPattern) ||
        (duplicateError.keyValue && 'invoiceNumber' in duplicateError.keyValue) ||
        (duplicateError.keyValue && 'invoiceNumberYear' in duplicateError.keyValue) ||
        (duplicateError.keyValue && 'invoiceNumberSequence' in duplicateError.keyValue) ||
        message.includes('invoiceNumber') ||
        message.includes('unique_user_invoice_number') ||
        message.includes('unique_company_invoice_number') ||
        message.includes('unique_user_invoice_number_sequence')
    );
  }

  return message.includes('E11000') && message.includes('invoiceNumber');
}
// ── Client report 17 Dec 2026 (I8): draft invoices ─────────────────────────────────────────────────────────────

/** Placeholder number of a draft (not in the legal series; unique per company because the id is). */
export function draftInvoiceNumber(id: IdLike): string {
  return `DRAFT-${String(id)}`;
}

export function isDraftInvoiceNumber(invoiceNumber: string | null | undefined): boolean {
  return typeof invoiceNumber === 'string' && invoiceNumber.startsWith('DRAFT-');
}

/**
 * Creates a draft invoice: no number of the series is used (placeholder DRAFT-<id>), status "draft". It enters the
 * initial step of the company's invoice workflow like any invoice. The trial quota is checked when it is issued.
 */
export async function createDraftInvoice(params: {
  companyId?: IdLike | null;
  userId?: IdLike | null;
  payload: Record<string, unknown>;
}) {
  const companyId = await resolveRecordCompanyId({ companyId: params.companyId, userId: params.userId });
  if (!companyId) {
    throw new TenantContextError('Company context missing for invoice numbering');
  }
  const workflowFields = await initialWorkflowFields({ companyId, entity: 'invoice', userId: params.userId });
  const { Types } = await import('mongoose');
  const _id = new Types.ObjectId();
  return Invoice.create({
    ...params.payload,
    ...workflowFields,
    _id,
    companyId,
    status: 'draft',
    invoiceNumber: draftInvoiceNumber(_id),
    invoiceNumberYear: null,
    invoiceNumberSequence: null,
    invoiceNumberPattern: null,
  });
}

export class InvoiceNotDraftError extends Error {
  readonly code = 'invoice.notDraft';
  constructor() {
    super('Only a draft invoice can be issued');
    this.name = 'InvoiceNotDraftError';
  }
}

/**
 * Issues a draft: allocates the next number of the company's series (same counter, pattern and TEST series as
 * createInvoiceWithUniqueNumber) and turns the draft into an unpaid invoice, in one transaction (an aborted issue
 * gives the number back: no gap; two concurrent issues of the same draft: one wins, the other gets
 * InvoiceNotDraftError). `set` carries the issue date / due date chosen by the caller.
 */
export async function issueDraftInvoice(params: {
  companyId: IdLike;
  invoiceId: IdLike;
  set: { date: Date; dueDate: Date | null };
  now?: Date;
}): Promise<{ invoiceNumber: string }> {
  const companyId = await resolveRecordCompanyId({ companyId: params.companyId });
  if (!companyId) {
    throw new TenantContextError('Company context missing for invoice numbering');
  }
  const year = params.set.date.getFullYear();
  const { inTransaction } = await import('@/lib/materials/stock-ledger');

  const attempt = async () => {
    await assertTrialCapacity(companyId, 'invoices');
    const config = await invoiceNumbering(companyId, year);
    const renderDate = params.set.date;
    return inTransaction(async (session) => {
      const draft = await Invoice.findOne({ _id: params.invoiceId, companyId, status: 'draft' })
        .select('_id')
        .session(session)
        .lean<{ _id: unknown } | null>();
      if (!draft) throw new InvoiceNotDraftError();
      const sequence = await nextSequence({ companyId, key: config.key, session });
      const invoiceNumber = renderNumber(config.pattern, { date: renderDate, seq: sequence, year });
      try {
        const updated = await Invoice.updateOne(
          { _id: params.invoiceId, companyId, status: 'draft' },
          {
            $set: {
              status: 'unpaid',
              invoiceNumber,
              invoiceNumberYear: year,
              invoiceNumberSequence: sequence,
              invoiceNumberPattern: config.pattern,
              ...(config.test ? { isTestDocument: true } : {}),
              date: params.set.date,
              dueDate: params.set.dueDate,
              issuedAt: params.now ?? new Date(),
            },
          },
          { session }
        );
        if (updated.matchedCount !== 1) throw new InvoiceNotDraftError();
      } catch (error) {
        if (isInvoiceNumberDuplicateError(error)) throw new NumberingConflictError('invoice');
        throw error;
      }
      return { invoiceNumber };
    });
  };

  let result: { invoiceNumber: string };
  try {
    result = await attempt();
  } catch (error) {
    if (!isNumberingConflictError(error)) throw error;
    await healInvoiceSequence({ companyId, year });
    result = await attempt();
  }
  await recordTrialUsage(companyId, 'invoices', String(params.invoiceId));
  return result;
}
