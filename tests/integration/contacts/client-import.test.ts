/**
 * Contact import (POST /api/clients/import) through the real route handler (session mocked): the preview flags
 * invalid rows and duplicates (existing contacts and inside the file), the import creates the valid rows in the
 * caller's company only, skips duplicates, is safe to retry, records an audit entry and needs clients:create.
 */
import mongoose from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import AuditLog from '@/db/models/AuditLog';
import Client from '@/db/models/Client';
import Supplier from '@/db/models/Supplier';
import { guessClientImportMapping, normalizeClientImportRow, rowValues } from '@/lib/clients/import';
import { makeClient } from '@/tests/setup/factories';
import { clearDb, startMongo, stopMongo } from '@/tests/setup/mongo';

import { request, seedTenant, type SessionUser, type Tenant } from '../custom-fields/helpers';

const session: { user: SessionUser | null } = { user: null };
vi.mock('@/utils/middlewares/useMe', () => {
  const getMe = async () => (session.user ? { success: true, message: 'ok', user: session.user } : { success: false, message: 'Unauthorized' });
  return { default: getMe, useMe: getMe };
});

import { POST as importRoute } from '@/app/api/clients/import/route';

type RowResult = { row: number; status: string; errors?: Array<{ field: string; code?: string }>; duplicate?: { kind: string; source: string; row?: number } };
type ImportAnswer = { success: boolean; data: { rows: RowResult[]; summary: { created: number; ready: number; skipped: number; errors: number } } };

let A: Tenant;
let B: Tenant;

const HEADERS = ['Type', 'Société', 'Nom', 'Prénom', 'E-mail', 'Téléphone', 'Ville', 'Catégorie'];
const FILE = [
  ['Société', 'ACME SA', '', '', 'info@acme.lu', '22 33 44', 'Luxembourg', 'Client'],
  ['Particulier', '', 'Dupont', 'Jean', 'jean@dupont.lu', '', 'Esch', ''],
  ['Particulier', '', 'Muller', '', '', '', '', ''], // no first name: invalid
  ['Société', 'Béton Existant', '', '', '', '', '', ''], // already a contact of company A
  ['Société', 'Acme S.A.', '', '', '', '', '', ''], // same company as row 2 of the file
  ['Particulier', '', 'Weber', 'Anne', 'not-an-email', '', '', ''], // invalid e-mail
];

function rows(allow: number[] = []) {
  const mapping = guessClientImportMapping(HEADERS);
  return FILE.map((cells, index) => ({
    row: index + 2,
    allowDuplicate: allow.includes(index + 2),
    data: normalizeClientImportRow(rowValues(cells, mapping), { defaultRole: 'client' }) as Record<string, unknown>,
  }));
}

async function post(body: unknown, status = 200): Promise<ImportAnswer> {
  const response = await importRoute(request('/api/clients/import', 'POST', body));
  const json = await response.json();
  expect(response.status, JSON.stringify(json)).toBe(status);
  return json as ImportAnswer;
}

const byRow = (answer: ImportAnswer) => Object.fromEntries(answer.data.rows.map((row) => [row.row, row]));

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  A = await seedTenant('Alpha Toiture');
  B = await seedTenant('Beta Bau');
  await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: 'Béton Existant', email: 'contact@beton.lu' });
  // Company B already has ACME: it must not count as a duplicate for A, nor be touched.
  await makeClient({ userId: B.admin.id, companyId: B.companyId, fullName: 'ACME SA', email: 'info@acme.lu' });
  session.user = A.admin;
});

describe('POST /api/clients/import', () => {
  it('preview: checks every row with the manual-create rules and flags duplicates, writing nothing', async () => {
    const answer = await post({ dryRun: true, fileName: 'contacts.csv', rows: rows() });
    const result = byRow(answer);
    expect(result[2].status).toBe('ready');
    expect(result[3].status).toBe('ready');
    expect(result[4]).toMatchObject({ status: 'invalid', errors: [expect.objectContaining({ field: 'firstName' })] });
    expect(result[5]).toMatchObject({ status: 'duplicate', duplicate: { kind: 'company', source: 'existing' } });
    expect(result[6]).toMatchObject({ status: 'duplicate', duplicate: { kind: 'company', source: 'file', row: 2 } });
    expect(result[7]).toMatchObject({ status: 'invalid', errors: [expect.objectContaining({ field: 'email' })] });
    expect(answer.data.summary).toEqual({ created: 0, ready: 2, skipped: 2, errors: 2 });
    expect(await Client.countDocuments({ companyId: A.companyId })).toBe(1);
    expect(await AuditLog.countDocuments({ fieldName: 'import' })).toBe(0);
  });

  it('import: creates the valid rows in the caller company, skips duplicates, records one audit entry', async () => {
    const answer = await post({ dryRun: false, fileName: 'contacts.csv', rows: rows() });
    expect(answer.data.summary).toEqual({ created: 2, ready: 0, skipped: 2, errors: 2 });

    const created = await Client.find({ companyId: A.companyId }).sort({ createdAt: 1 }).lean<Array<Record<string, unknown>>>();
    expect(created.map((client) => client.fullName)).toEqual(['Béton Existant', 'ACME SA', 'Jean Dupont']);
    expect(created[1]).toMatchObject({ clientType: 'company', email: 'info@acme.lu', phone: '22 33 44', roles: ['client'], user: new mongoose.Types.ObjectId(A.admin.id) });
    expect(created[1].addressDetails).toMatchObject({ city: 'Luxembourg' });
    expect(created[2]).toMatchObject({ clientType: 'individual', firstName: 'Jean', lastName: 'Dupont', roles: ['client'] });

    // Company B is untouched.
    expect(await Client.countDocuments({ companyId: B.companyId })).toBe(1);

    const audit = await AuditLog.find({ fieldName: 'import' }).lean<Array<{ companyId: mongoose.Types.ObjectId; action: string; newValue: { created: number; clientIds: string[] } }>>();
    expect(audit).toHaveLength(1);
    expect(String(audit[0].companyId)).toBe(String(A.companyId));
    expect(audit[0]).toMatchObject({ action: 'created', newValue: { created: 2, fileName: 'contacts.csv' } });
    expect(audit[0].newValue.clientIds).toHaveLength(2);
  });

  it('is safe to retry: the same request sent again creates nothing, also with duplicates allowed', async () => {
    const first = await post({ dryRun: false, rows: rows() });
    expect(first.data.summary.created).toBe(2);
    expect((await post({ dryRun: false, rows: rows() })).data.summary).toEqual({ created: 0, ready: 0, skipped: 4, errors: 2 });
    expect(await Client.countDocuments({ companyId: A.companyId })).toBe(3);

    // The user keeps the duplicates of rows 5 and 6: created once (they differ from the stored contacts)…
    const forced = await post({ dryRun: false, rows: rows([2, 3, 5, 6]) });
    const result = byRow(forced);
    expect(result[2].status).toBe('exists'); // identical to the contact the first run created
    expect(result[3].status).toBe('exists');
    expect(result[5].status).toBe('created'); // the stored « Béton Existant » has an e-mail, this row has none
    expect(result[6].status).toBe('created');
    expect(await Client.countDocuments({ companyId: A.companyId })).toBe(5);

    // …and never twice.
    const retry = await post({ dryRun: false, rows: rows([2, 3, 5, 6]) });
    expect(retry.data.summary.created).toBe(0);
    expect(retry.data.rows.filter((row) => row.status === 'exists').map((row) => row.row)).toEqual([2, 3, 5, 6]);
    expect(await Client.countDocuments({ companyId: A.companyId })).toBe(5);
  });

  it('a duplicate is skipped unless the user keeps it', async () => {
    const duplicate = { row: 2, data: { clientType: 'company', companyName: 'Béton Existant', email: 'chantier@beton.lu' } };
    expect((await post({ dryRun: false, rows: [duplicate] })).data.rows[0]).toMatchObject({ status: 'duplicate', duplicate: { kind: 'company', source: 'existing' } });
    expect((await post({ dryRun: false, rows: [{ ...duplicate, allowDuplicate: true }] })).data.rows[0].status).toBe('created');
    expect(await Client.countDocuments({ companyId: A.companyId, companyName: 'Béton Existant' })).toBe(2);
  });

  it('supplier roles need suppliers:create and get their supplier record', async () => {
    const answer = await post({ dryRun: false, rows: [{ row: 2, data: { clientType: 'company', companyName: 'Sable SARL', roles: ['supplier'] } }] });
    expect(answer.data.summary.created).toBe(1);
    expect(await Supplier.countDocuments({ companyId: A.companyId, fullName: 'Sable SARL' })).toBe(1);
  });

  it('needs clients:create and a well-formed body', async () => {
    session.user = { ...A.technician };
    await post({ dryRun: true, rows: rows() }, 403);
    session.user = null;
    await post({ dryRun: true, rows: rows() }, 401);
    session.user = A.admin;
    await post({ dryRun: false, rows: [] }, 400);
    await post({ dryRun: false, rows: Array.from({ length: 2001 }, (_, index) => ({ row: index + 2, data: {} })) }, 400);
    expect(await Client.countDocuments({ companyId: A.companyId })).toBe(1);
  });

  it('never writes to another company: B importing the same file only sees and fills its own contacts', async () => {
    session.user = B.admin;
    const answer = await post({ dryRun: false, rows: rows() });
    const result = byRow(answer);
    expect(result[2]).toMatchObject({ status: 'duplicate', duplicate: { source: 'existing' } }); // B's own ACME
    expect(result[3].status).toBe('created');
    expect(result[5].status).toBe('created'); // « Béton Existant » belongs to A, not B
    expect(result[6]).toMatchObject({ status: 'duplicate', duplicate: { source: 'existing' } });
    expect(await Client.countDocuments({ companyId: A.companyId })).toBe(1);
    expect(await Client.countDocuments({ companyId: B.companyId })).toBe(3);
  });
});
