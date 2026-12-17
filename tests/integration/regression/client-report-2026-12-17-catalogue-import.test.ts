/**
 * Client report 17 Dec 2026 — F1: catalogue import (POST /api/catalogue/import) through the real route handler
 * (session mocked). The preview flags invalid rows and duplicates (existing items and inside the file) and writes
 * nothing; the import creates the valid rows in the caller's company only, skips duplicates, is safe to retry,
 * records an audit entry, drops the cost price for a caller who may not see it, and needs catalogue:create.
 */
import mongoose from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import AuditLog from '@/db/models/AuditLog';
import CatalogueItem from '@/db/models/Catelogue';
import { catalogueRowValues, guessCatalogueImportMapping, normalizeCatalogueImportRow } from '@/lib/catalogue/import';
import { clearDb, startMongo, stopMongo } from '@/tests/setup/mongo';

import { request, seedTenant, type SessionUser, type Tenant } from '../custom-fields/helpers';

const session: { user: SessionUser | null } = { user: null };
vi.mock('@/utils/middlewares/useMe', () => {
  const getMe = async () => (session.user ? { success: true, message: 'ok', user: session.user } : { success: false, message: 'Unauthorized' });
  return { default: getMe, useMe: getMe };
});

import { POST as importRoute } from '@/app/api/catalogue/import/route';
import { importCatalogueItems } from '@/db/repository/catalogue-import';

type RowResult = { row: number; status: string; errors?: Array<{ field: string; code?: string }>; duplicate?: { source: string; row?: number; name: string } };
type ImportAnswer = { success: boolean; data: { rows: RowResult[]; summary: { created: number; ready: number; skipped: number; errors: number } } };

let A: Tenant;
let B: Tenant;

const HEADERS = ['Réf.', 'Désignation', 'Type', 'Unité', 'Prix HT', 'TVA %', "Prix d'achat HT"];
const FILE = [
  ['TU-1', 'Tuile terre cuite', 'Fourniture', 'm²', '42,80', '17', '30'],
  ['', 'Pose de tuiles', 'Prestation', 'm²', '35', '', ''],
  ['', 'Gouttière zinc', 'Fourniture', 'ml', 'sur devis', '17', ''], // unreadable price
  ['', 'Démoussage', 'Produit', 'm²', '8,50', '', ''], // already in company A's catalogue (as a service)
  ['', 'TUILE TERRE CUITE', 'Produit', 'm²', '43', '17', ''], // same as line 2 of the file
  ['', '', 'Produit', 'u', '10', '', ''], // no name
];

function rows(allow: number[] = []) {
  const mapping = guessCatalogueImportMapping(HEADERS);
  return FILE.map((cells, index) => {
    const { payload, issues } = normalizeCatalogueImportRow(catalogueRowValues(cells, mapping), { defaultVatRate: 17, locale: 'fr' });
    return { row: index + 2, allowDuplicate: allow.includes(index + 2), issues, data: payload as Record<string, unknown> };
  });
}

async function post(body: unknown, status = 200): Promise<ImportAnswer> {
  const response = await importRoute(request('/api/catalogue/import', 'POST', body));
  const json = await response.json();
  expect(response.status, JSON.stringify(json)).toBe(status);
  return json as ImportAnswer;
}

const byRow = (answer: ImportAnswer) => Object.fromEntries(answer.data.rows.map((row) => [row.row, row]));

async function item(tenant: Tenant, name: string, type: 'product' | 'service', priceExcludingTax: number) {
  return CatalogueItem.create({ companyId: tenant.companyId, user: new mongoose.Types.ObjectId(tenant.admin.id), name, type, priceExcludingTax, priceIncludingTax: Math.round(priceExcludingTax * 1.17), vatRate: 17, currency: 'EUR' });
}

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  A = await seedTenant('Alpha Toiture');
  B = await seedTenant('Beta Bau');
  await item(A, 'Démoussage', 'service', 850);
  // Company B already has the tile: it must not count as a duplicate for A, nor be touched.
  await item(B, 'Tuile terre cuite', 'product', 4000);
  session.user = A.admin;
});

describe('POST /api/catalogue/import (F1)', () => {
  it('preview: checks every row and flags duplicates, writing nothing', async () => {
    const result = byRow(await post({ dryRun: true, fileName: 'tarifs.csv', rows: rows() }));
    expect(result[2].status).toBe('ready');
    expect(result[3].status).toBe('ready');
    expect(result[4]).toMatchObject({ status: 'invalid', errors: [expect.objectContaining({ field: 'priceExcludingTax', code: 'invalidPrice' })] });
    expect(result[5]).toMatchObject({ status: 'duplicate', duplicate: { source: 'existing', name: 'Démoussage' } });
    expect(result[6]).toMatchObject({ status: 'duplicate', duplicate: { source: 'file', row: 2 } });
    expect(result[7]).toMatchObject({ status: 'invalid', errors: [expect.objectContaining({ field: 'name' })] });
    expect(await CatalogueItem.countDocuments({ companyId: A.companyId })).toBe(1);
  });

  it('import: creates the valid rows in the caller company, with prices in cents and the reference in the description', async () => {
    const answer = await post({ dryRun: false, fileName: 'tarifs.csv', rows: rows() });
    expect(answer.data.summary).toEqual({ created: 2, ready: 0, skipped: 2, errors: 2 });
    const tile = await CatalogueItem.findOne({ companyId: A.companyId, name: 'Tuile terre cuite' }).lean<Record<string, unknown>>();
    expect(tile).toMatchObject({ type: 'product', unit: 'm²', priceExcludingTax: 4280, priceIncludingTax: 5008, vatRate: 17, costPriceExcludingTax: 3000, description: 'Réf. : TU-1' });
    const labour = await CatalogueItem.findOne({ companyId: A.companyId, name: 'Pose de tuiles' }).lean<Record<string, unknown>>();
    expect(labour).toMatchObject({ type: 'service', priceExcludingTax: 3500, vatRate: 17 });
    // Company B is untouched.
    expect(await CatalogueItem.countDocuments({ companyId: B.companyId })).toBe(1);
    const audit = await AuditLog.findOne({ companyId: A.companyId, fieldName: 'import' }).lean<{ newValue: { created: number; fileName: string } }>();
    expect(audit?.newValue).toMatchObject({ created: 2, fileName: 'tarifs.csv' });
  });

  it('a duplicate the user ticks is created once; a retry creates nothing more', async () => {
    await post({ dryRun: false, rows: rows([5]) });
    expect(await CatalogueItem.countDocuments({ companyId: A.companyId, name: 'Démoussage' })).toBe(2);
    const retry = await post({ dryRun: false, rows: rows([5]) });
    expect(retry.data.summary.created).toBe(0);
    expect(await CatalogueItem.countDocuments({ companyId: A.companyId })).toBe(4);
  });

  it('needs catalogue:create and a session', async () => {
    session.user = { ...A.technician };
    expect((await importRoute(request('/api/catalogue/import', 'POST', { dryRun: true, rows: rows() }))).status).toBe(403);
    session.user = null;
    expect((await importRoute(request('/api/catalogue/import', 'POST', { dryRun: true, rows: rows() }))).status).toBe(401);
    expect(await CatalogueItem.countDocuments({ companyId: A.companyId })).toBe(1);
  });

  it('drops the cost price when the caller may not see it (custom role permissions)', async () => {
    const result = await importCatalogueItems({
      scope: { companyId: A.companyId, companyUserIds: [] },
      companyId: String(A.companyId),
      userId: A.admin.id,
      canViewCost: false,
      dryRun: false,
      rows: rows().slice(0, 1),
    });
    expect(result.summary.created).toBe(1);
    const tile = await CatalogueItem.findOne({ companyId: A.companyId, name: 'Tuile terre cuite' }).lean<Record<string, unknown>>();
    expect(tile?.costPriceExcludingTax ?? null).toBeNull();
  });
});
