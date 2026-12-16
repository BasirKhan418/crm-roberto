/**
 * Contact import (POST /api/clients/import). Error `code`s (the dialog translates them): Zod codes, unknownCategory,
 * supplierRoleForbidden, customFields, trialLimit, failed. Every row is checked with the manual-create rules (createClientSchema),
 * compared with the company's contacts and with the rows before it, then created in the caller's company through
 * createClient (workflow step, free-trial quota, companyId of the session) — never in another company.
 *
 * Safe to retry: a row matching an existing contact is skipped; a row the user chose to import although it matched
 * one is still skipped when an identical contact (same name, e-mail, company and phone) exists, which is the case
 * when a first attempt already created it. Only one import runs at a time per company (per server process).
 */
import mongoose from 'mongoose';

import ConnectDb from '@/db/connectDb';
import Client from '@/db/models/Client';
import { recordAuditLog } from '@/db/repository/audit';
import { createClient } from '@/db/repository/client';
import { assertSupplierCapacity, rolesNeedNewSupplier, syncSupplierOfContact } from '@/db/repository/contact';
import { contactDuplicateKeys, contactFingerprint, identityOfPayload, type ContactIdentity, type DuplicateKind } from '@/lib/clients/import';
import { supplierSideRolesOf } from '@/lib/clients/roles';
import { validateRecordCustomFields } from '@/lib/custom-fields/server';
import { createI18nKey } from '@/lib/i18n/messages';
import { scopedFilter, type TenantScope } from '@/lib/tenant';
import { isTrialLimitError } from '@/lib/trial/http';
import { createClientSchema, type CreateClientDTO } from '@/validators/client.schema';

export type ClientImportIssue = { field: string; message: string; code?: string };

export type ClientImportDuplicate = { kind: DuplicateKind; source: 'existing' | 'file'; name: string; row?: number };

export type ClientImportRowStatus =
  /** Preview: will be created. */
  | 'ready'
  | 'created'
  /** Matches a contact (or an earlier row): skipped unless the user allows it. */
  | 'duplicate'
  /** Allowed duplicate, but an identical contact already exists (a retry): skipped. */
  | 'exists'
  | 'invalid'
  | 'error';

export type ClientImportRowResult = {
  row: number;
  status: ClientImportRowStatus;
  errors?: ClientImportIssue[];
  duplicate?: ClientImportDuplicate;
  id?: string;
};

export type ClientImportResult = {
  dryRun: boolean;
  rows: ClientImportRowResult[];
  summary: { created: number; ready: number; skipped: number; errors: number };
};

export class ClientImportBusyError extends Error {
  constructor() {
    super('A contact import is already running for this company');
    this.name = 'ClientImportBusyError';
  }
}

const running = new Set<string>();

type ExistingContact = ContactIdentity & { _id: mongoose.Types.ObjectId };

function issuesOf(error: { issues: Array<{ path: PropertyKey[]; message: string; code: string }> }): ClientImportIssue[] {
  return error.issues.map((issue) => {
    const field = issue.path.map(String).join('.') || 'general';
    // An unknown « Catégorie » is kept in roles as typed: say so instead of Zod's enum text.
    if (field.startsWith('roles')) return { field: 'roles', message: 'Unknown category', code: 'unknownCategory' };
    return { field, message: issue.message, code: issue.code };
  });
}

/** The company's contacts by duplicate key and by fingerprint (one query, identity fields only). */
async function loadExisting(scope: TenantScope) {
  const contacts = await Client.find(scopedFilter(scope, 'user', {}))
    .select({ clientType: 1, fullName: 1, email: 1, companyName: 1, phone: 1 })
    .lean<ExistingContact[]>();
  const byKey = new Map<string, ExistingContact>();
  const fingerprints = new Set<string>();
  for (const contact of contacts) {
    for (const { key } of contactDuplicateKeys(contact)) if (!byKey.has(key)) byKey.set(key, contact);
    fingerprints.add(contactFingerprint(contact));
  }
  return { byKey, fingerprints };
}

export async function importClients(params: {
  scope: TenantScope;
  companyId: string;
  userId: string;
  /** suppliers:create — needed for rows with the « Fournisseur » / « Sous-traitant » roles. */
  canCreateSuppliers: boolean;
  dryRun: boolean;
  fileName?: string | null;
  rows: ReadonlyArray<{ row: number; allowDuplicate?: boolean; data: Record<string, unknown> }>;
}): Promise<ClientImportResult> {
  await ConnectDb();
  const lockKey = String(params.scope.companyId);
  if (!params.dryRun) {
    if (running.has(lockKey)) throw new ClientImportBusyError();
    running.add(lockKey);
  }
  try {
    return await runImport(params);
  } finally {
    if (!params.dryRun) running.delete(lockKey);
  }
}

async function runImport(params: Parameters<typeof importClients>[0]): Promise<ClientImportResult> {
  // Required custom fields cannot come from a file: the same check as the manual create, once for every row.
  const customFields = await validateRecordCustomFields({ companyId: params.companyId, entity: 'client', input: undefined });
  const customFieldIssue: ClientImportIssue | null = customFields.ok
    ? null
    : { field: 'customFields', message: (customFields.payload as { message?: string }).message ?? createI18nKey('validation.invalidInput'), code: 'customFields' };

  const existing = await loadExisting(params.scope);
  const seen = new Map<string, number>();
  const results: ClientImportRowResult[] = [];
  const createdIds: string[] = [];
  let stopped: ClientImportIssue | null = null;

  for (const input of params.rows) {
    const result: ClientImportRowResult = { row: input.row, status: 'ready' };
    results.push(result);

    // The client never sends customFields nor fullName: the manual-create rules compute them.
    const data: Record<string, unknown> = { ...input.data };
    delete data.customFields;
    const parsed = createClientSchema.safeParse(data);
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
    const payload: CreateClientDTO = parsed.data;
    if (supplierSideRolesOf(payload.roles).length > 0 && !params.canCreateSuppliers) {
      result.status = 'invalid';
      result.errors = [{ field: 'roles', message: createI18nKey('contacts.supplierRoleForbidden'), code: 'supplierRoleForbidden' }];
      continue;
    }

    const identity = identityOfPayload(payload);
    const keys = contactDuplicateKeys(identity);
    for (const { kind, key } of keys) {
      const contact = existing.byKey.get(key);
      if (contact) {
        result.duplicate = { kind, source: 'existing', name: contact.fullName ?? '' };
        break;
      }
      const row = seen.get(key);
      if (row !== undefined) {
        result.duplicate = { kind, source: 'file', name: identity.fullName ?? '', row };
        break;
      }
    }
    const remember = () => {
      for (const { key } of keys) if (!seen.has(key)) seen.set(key, input.row);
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
    const fingerprint = contactFingerprint(identity);
    if (result.duplicate && existing.fingerprints.has(fingerprint)) {
      result.status = 'exists';
      continue;
    }
    if (stopped) {
      result.status = 'error';
      result.errors = [stopped];
      continue;
    }

    try {
      const name = payload.companyName ?? identity.fullName;
      if (await rolesNeedNewSupplier({ scope: params.scope, roles: payload.roles, name, vatNumber: payload.vatNumber })) {
        await assertSupplierCapacity(params.companyId);
      }
      const created = await createClient(params.userId, { ...payload, customFields: customFields.ok ? customFields.value : {} }, params.companyId);
      const id = String(created._id);
      if (supplierSideRolesOf(payload.roles).length > 0) {
        await syncSupplierOfContact({ scope: params.scope, companyId: params.companyId, userId: params.userId }, id);
      }
      result.status = 'created';
      result.id = id;
      createdIds.push(id);
      existing.fingerprints.add(fingerprint);
      remember();
    } catch (error) {
      result.status = 'error';
      if (isTrialLimitError(error)) {
        // The free-trial quota is reached: the following rows would all fail the same way.
        stopped = { field: 'general', message: 'Free trial limit reached', code: 'trialLimit' };
        result.errors = [stopped];
      } else {
        console.error('[client import] row', input.row, error);
        result.errors = [{ field: 'general', message: 'The row could not be created', code: 'failed' }];
      }
    }
  }

  const count = (status: ClientImportRowStatus) => results.filter((row) => row.status === status).length;
  const summary = {
    created: count('created'),
    ready: count('ready'),
    skipped: count('duplicate') + count('exists'),
    errors: count('invalid') + count('error'),
  };

  if (!params.dryRun) {
    await recordAuditLog({
      entityType: 'client',
      entityId: `import:${new mongoose.Types.ObjectId().toHexString()}`,
      companyId: params.companyId,
      action: 'created',
      fieldName: 'import',
      newValue: { fileName: params.fileName ?? null, rows: params.rows.length, ...summary, clientIds: createdIds },
      performedBy: params.userId,
      source: 'ui',
    });
  }

  return { dryRun: params.dryRun, rows: results, summary };
}
