/**
 * Client report 17 Dec 2026 (R23, R24): a CSV with "Type" (holding categories), "Fonction" and "Site web" columns,
 * read and mapped as the dialog does, then imported through POST /api/clients/import (session mocked): the type
 * column fills the roles, job title and website are stored on the contact.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import Client from '@/db/models/Client';
import { getClientById } from '@/db/repository/client';
import { guessClientImportMapping, normalizeClientImportRow, parseClientImportFile, rowValues } from '@/lib/clients/import';
import { clearDb, startMongo, stopMongo } from '@/tests/setup/mongo';

import { request, seedTenant, type SessionUser, type Tenant } from '../custom-fields/helpers';

const session: { user: SessionUser | null } = { user: null };
vi.mock('@/utils/middlewares/useMe', () => {
  const getMe = async () => (session.user ? { success: true, message: 'ok', user: session.user } : { success: false, message: 'Unauthorized' });
  return { default: getMe, useMe: getMe };
});

import { POST as importRoute } from '@/app/api/clients/import/route';

let A: Tenant;

const CSV = [
  'Type;Société;Nom;Prénom;Fonction;Site web;E-mail',
  'Client;ACME SA;;;Gérant;www.acme.lu;info@acme.lu',
  'Architecte;Plans SARL;;;;https://plans.lu;',
  'Client;;Dupont;Jean;Directeur technique;;jean@dupont.lu',
].join('\r\n');

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  A = await seedTenant('Alpha Toiture');
  session.user = A.admin;
});

describe('contacts import, client report 17 Dec 2026', () => {
  it('a "Type" column of categories fills the roles; fonction and site web are stored and returned', async () => {
    const table = await parseClientImportFile(new TextEncoder().encode(CSV), 'contacts.csv');
    const mapping = guessClientImportMapping(table.headers, table.rows);
    expect(mapping).toEqual(['category', 'companyName', 'lastName', 'firstName', 'jobTitle', 'website', 'email']);

    const rows = table.rows.map((row) => ({ row: row.row, data: normalizeClientImportRow(rowValues(row.cells, mapping), { defaultRole: 'client' }) as Record<string, unknown> }));
    const response = await importRoute(request('/api/clients/import', 'POST', { dryRun: false, fileName: 'contacts.csv', rows }));
    const json = (await response.json()) as { success: boolean; data: { summary: { created: number; errors: number } } };
    expect(response.status, JSON.stringify(json)).toBe(200);
    expect(json.data.summary).toMatchObject({ created: 3, errors: 0 });

    const created = await Client.find({ companyId: A.companyId }).sort({ createdAt: 1 }).lean<Array<Record<string, unknown>>>();
    expect(created).toHaveLength(3);
    expect(created[0]).toMatchObject({ clientType: 'company', companyName: 'ACME SA', roles: ['client'], jobTitle: 'Gérant', website: 'www.acme.lu' });
    expect(created[1]).toMatchObject({ clientType: 'company', companyName: 'Plans SARL', roles: ['architect'], jobTitle: null, website: 'https://plans.lu' });
    expect(created[2]).toMatchObject({ clientType: 'individual', firstName: 'Jean', lastName: 'Dupont', roles: ['client'], jobTitle: 'Directeur technique' });

    const detail = await getClientById(A.scope, String(created[0]._id));
    expect(detail).toMatchObject({ jobTitle: 'Gérant', website: 'www.acme.lu' });
  });
});
