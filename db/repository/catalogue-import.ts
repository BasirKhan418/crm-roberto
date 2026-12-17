/**
 * Client report 17 Dec 2026 (F1): catalogue import (POST /api/catalogue/import). Every row is checked with the
 * manual-create rules (createCatalogueItemSchema), compared with the company's catalogue and with the rows before it
 * (same name), then created in the caller's company through createCatalogueItem — never in another company.
 *
 * Safe to retry: a row matching an existing item is skipped unless the user chose to import it anyway; a duplicate
 * the user allowed is still skipped when an identical item (same name, type, price, VAT and unit) exists, which is the
 * case when a first attempt already created it. Only one import runs at a time per company (per server process).
 */
import mongoose from 'mongoose';

import ConnectDb from '@/db/connectDb';
import CatalogueItem from '@/db/models/Catelogue';
import { recordAuditLog } from '@/db/repository/audit';
import { createCatalogueItem } from '@/db/repository/catalogue';
import { catalogueDuplicateKey } from '@/lib/catalogue/import';
import { validateRecordCustomFields } from '@/lib/custom-fields/server';
import { withoutHiddenCatalogueCost } from '@/lib/financials/catalogue';
import { createI18nKey } from '@/lib/i18n/messages';
import { scopedFilter, type TenantScope } from '@/lib/tenant';
import { createCatalogueItemSchema, type CreateCatalogueItemDTO } from '@/validators/catalogue.schema';

export type CatalogueImportIssue = { field: string; message: string; code?: string };
export type CatalogueImportDuplicate = { source: 'existing' | 'file'; name: string; row?: number };
export type CatalogueImportRowStatus = 'ready' | 'created' | 'duplicate' | 'exists' | 'invalid' | 'error';

export type CatalogueImportRowResult = {
  row: number;
  status: CatalogueImportRowStatus;
  errors?: CatalogueImportIssue[];
  duplicate?: CatalogueImportDuplicate;
  id?: string;
};

export type CatalogueImportResult = {
  dryRun: boolean;
  rows: CatalogueImportRowResult[];
  summary: { created: number; ready: number; skipped: number; errors: number };
};

export class CatalogueImportBusyError extends Error {
  constructor() {
    super('A catalogue import is already running for this company');
    this.name = 'CatalogueImportBusyError';
  }
}

const running = new Set<string>();

type ExistingItem = { _id: mongoose.Types.ObjectId; name: string; type: string; priceExcludingTax: number; vatRate: number; unit?: string | null };

function fingerprintOf(item: { name?: string | null; type?: string | null; priceExcludingTax?: number | null; vatRate?: number | null; unit?: string | null }): string {
  return [catalogueDuplicateKey(item), item.type ?? '', item.priceExcludingTax ?? '', item.vatRate ?? '', (item.unit ?? '').trim().toLowerCase()].join('|');
}

function issuesOf(error: { issues: Array<{ path: PropertyKey[]; message: string; code: string }> }): CatalogueImportIssue[] {
  return error.issues.map((issue) => ({ field: issue.path.map(String).join('.') || 'general', message: issue.message, code: issue.code }));
}

async function loadExisting(scope: TenantScope) {
  const items = await CatalogueItem.find(scopedFilter(scope, 'user', {}))
    .select({ name: 1, type: 1, priceExcludingTax: 1, vatRate: 1, unit: 1 })
    .lean<ExistingItem[]>();
  const byKey = new Map<string, ExistingItem>();
  const fingerprints = new Set<string>();
  for (const item of items) {
    const key = catalogueDuplicateKey(item);
    if (key && !byKey.has(key)) byKey.set(key, item);
    fingerprints.add(fingerprintOf(item));
  }
  return { byKey, fingerprints };
}

export async function importCatalogueItems(params: {
  scope: TenantScope;
  companyId: string;
  userId: string;
  /** May the caller see (and so set) cost prices? Otherwise the column is dropped, like in the product form. */
  canViewCost: boolean;
  dryRun: boolean;
  fileName?: string | null;
  rows: ReadonlyArray<{ row: number; allowDuplicate?: boolean; issues?: ReadonlyArray<{ field: string; code: string }>; data: Record<string, unknown> }>;
}): Promise<CatalogueImportResult> {
  await ConnectDb();
  const lockKey = String(params.scope.companyId);
  if (!params.dryRun) {
    if (running.has(lockKey)) throw new CatalogueImportBusyError();
    running.add(lockKey);
  }
  try {
    return await runImport(params);
  } finally {
    if (!params.dryRun) running.delete(lockKey);
  }
}

async function runImport(params: Parameters<typeof importCatalogueItems>[0]): Promise<CatalogueImportResult> {
  // Required custom fields cannot come from a file: the same check as the manual create, once for every row.
  const customFields = await validateRecordCustomFields({ companyId: params.companyId, entity: 'catalogue', input: undefined });
  const customFieldIssue: CatalogueImportIssue | null = customFields.ok
    ? null
    : { field: 'customFields', message: (customFields.payload as { message?: string }).message ?? createI18nKey('validation.invalidInput'), code: 'customFields' };

  const existing = await loadExisting(params.scope);
  const seen = new Map<string, number>();
  const results: CatalogueImportRowResult[] = [];
  const createdIds: string[] = [];

  for (const input of params.rows) {
    const result: CatalogueImportRowResult = { row: input.row, status: 'ready' };
    results.push(result);

    // What the browser could not read (an amount, a type) is an error, never a silent 0 or a default.
    if (input.issues?.length) {
      result.status = 'invalid';
      result.errors = input.issues.map((issue) => ({ field: issue.field, message: issue.code, code: issue.code }));
      continue;
    }

    const data: Record<string, unknown> = withoutHiddenCatalogueCost({ ...input.data }, params.canViewCost);
    // A file never sets attachments nor custom fields.
    for (const key of ['customFields', 'attachmentUrl', 'attachmentKey', 'attachmentMimeType', 'attachmentName']) delete data[key];
    const parsed = createCatalogueItemSchema.safeParse(data);
    if (!parsed.success) {
      result.status = 'invalid';
      result.errors = issuesOf(parsed.error);
      continue;
    }
    if (customFieldIssue) {
      result.status = 'invalid';
      result.errors = [customFieldIssue];
      continue;
    }
    const payload: CreateCatalogueItemDTO = parsed.data;

    const key = catalogueDuplicateKey(payload);
    const match = existing.byKey.get(key);
    if (match) result.duplicate = { source: 'existing', name: match.name };
    else if (seen.has(key)) result.duplicate = { source: 'file', name: payload.name, row: seen.get(key) };
    const remember = () => {
      if (!seen.has(key)) seen.set(key, input.row);
    };

    if (params.dryRun) {
      if (result.duplicate) result.status = 'duplicate';
      remember();
      continue;
    }
    if (result.duplicate && !input.allowDuplicate) {
      result.status = 'duplicate';
      continue;
    }
    const fingerprint = fingerprintOf(payload);
    if (result.duplicate && existing.fingerprints.has(fingerprint)) {
      result.status = 'exists';
      continue;
    }

    try {
      const created = await createCatalogueItem(params.userId, { ...payload, customFields: customFields.ok ? customFields.value : {} }, params.companyId);
      result.status = 'created';
      result.id = String(created._id);
      createdIds.push(result.id);
      existing.fingerprints.add(fingerprint);
      remember();
    } catch (error) {
      console.error('[catalogue import] row', input.row, error);
      result.status = 'error';
      result.errors = [{ field: 'general', message: 'The row could not be created', code: 'failed' }];
    }
  }

  const count = (status: CatalogueImportRowStatus) => results.filter((row) => row.status === status).length;
  const summary = {
    created: count('created'),
    ready: count('ready'),
    skipped: count('duplicate') + count('exists'),
    errors: count('invalid') + count('error'),
  };

  if (!params.dryRun) {
    await recordAuditLog({
      entityType: 'catalogue',
      entityId: `import:${new mongoose.Types.ObjectId().toHexString()}`,
      companyId: params.companyId,
      action: 'created',
      fieldName: 'import',
      newValue: { fileName: params.fileName ?? null, rows: params.rows.length, ...summary, itemIds: createdIds },
      performedBy: params.userId,
      source: 'ui',
    });
  }

  return { dryRun: params.dryRun, rows: results, summary };
}
