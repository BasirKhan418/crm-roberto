/**
 * Client report 17 Dec 2026 — F1: catalogue import. Columns found in French and English files (and in our own
 * export), amounts read as written, VAT default, TTC-only prices, type words, reference kept in the description.
 */
import { describe, expect, it } from 'vitest';

import {
  catalogueDuplicateKey,
  catalogueRowValues,
  guessCatalogueImportMapping,
  isCatalogueHeader,
  normalizeCatalogueImportRow,
  parseCatalogueType,
  parseVatRate,
} from '@/lib/catalogue/import';
import { parseClientImportFile } from '@/lib/clients/import';

const utf8 = (text: string) => new TextEncoder().encode(text);
const row = (headers: string[], cells: string[], defaultVatRate = 17) =>
  normalizeCatalogueImportRow(catalogueRowValues(cells, guessCatalogueImportMapping(headers)), { defaultVatRate, locale: 'fr' });

describe('F1: column mapping', () => {
  it('reads a French supplier price list', () => {
    expect(guessCatalogueImportMapping(['Réf.', 'Désignation', 'Unité', 'P.U. HT', 'TVA %', "Prix d'achat", 'Type', 'Descriptif'])).toEqual([
      'reference', 'name', 'unit', 'priceExcludingTax', 'vatRate', 'costPriceExcludingTax', 'type', 'description',
    ]);
  });

  it('reads our own catalogue export (FR and EN) as is', () => {
    expect(guessCatalogueImportMapping(['Nom', 'Type', 'Prix HT (EUR)', 'TVA %', 'Prix TTC (EUR)'])).toEqual(['name', 'type', 'priceExcludingTax', 'vatRate', 'priceIncludingTax']);
    expect(guessCatalogueImportMapping(['Name', 'Type', 'Price excl. VAT (EUR)', 'VAT %', 'Price incl. VAT (EUR)'])).toEqual(['name', 'type', 'priceExcludingTax', 'vatRate', 'priceIncludingTax']);
  });

  it('finds the header row below a title, and each field is used once', async () => {
    const table = await parseClientImportFile(utf8('Tarifs 2027;;\n;;\nDésignation;Prix HT;Prix\nTuile;12,50;13\n'), 'tarifs.csv', isCatalogueHeader);
    expect(table.headers).toEqual(['Désignation', 'Prix HT', 'Prix']);
    expect(guessCatalogueImportMapping(table.headers)).toEqual(['name', 'priceExcludingTax', null]);
  });
});

describe('F1: rows', () => {
  const H = ['Réf.', 'Désignation', 'Unité', 'P.U. HT', 'TVA %', "Prix d'achat", 'Type'];

  it('reads amounts as written, in cents, with the reference at the top of the description', () => {
    expect(row(H, ['TU-12', 'Tuile terre cuite', 'm²', '1 234,50 €', '17 %', '980,1', 'Fourniture'])).toEqual({
      payload: { name: 'Tuile terre cuite', type: 'product', unit: 'm²', priceExcludingTax: 123450, vatRate: 17, costPriceExcludingTax: 98010, description: 'Réf. : TU-12' },
      issues: [],
    });
    expect(row(H, ['', 'Pose', 'h', '55', '', '', "Main-d'œuvre"], 8).payload).toMatchObject({ type: 'service', priceExcludingTax: 5500, vatRate: 8 });
  });

  it('derives the price excl. VAT from a TTC-only column', () => {
    expect(row(['Nom', 'Prix TTC', 'TVA'], ['Gouttière', '117,00', '17']).payload).toMatchObject({ priceExcludingTax: 10000, vatRate: 17 });
  });

  it('reports what it cannot read instead of guessing', () => {
    expect(row(H, ['', 'A', 'u', 'sur devis', '', '', '']).issues).toEqual([{ field: 'priceExcludingTax', code: 'invalidPrice' }]);
    expect(row(H, ['', 'B', 'u', '10', '170', '', '']).issues).toEqual([{ field: 'vatRate', code: 'invalidVatRate' }]);
    expect(row(H, ['', 'C', 'u', '10', '', '', 'Toiture']).issues).toEqual([{ field: 'type', code: 'unknownType' }]);
    expect(row(['Nom'], ['D']).issues).toEqual([{ field: 'priceExcludingTax', code: 'missingPrice' }]);
  });

  it('reads type words and VAT rates', () => {
    expect(parseCatalogueType('Prestation')).toBe('service');
    expect(parseCatalogueType('MATÉRIAUX')).toBe('product');
    expect(parseCatalogueType('Toiture')).toBeNull();
    expect(parseVatRate('0,17')).toBe(17);
    expect(parseVatRate('0')).toBe(0);
    expect(parseVatRate('3 %')).toBe(3);
    expect(parseVatRate('abc')).toBeNull();
  });

  it('duplicate key: same name (case, accents, dots ignored), whatever the type', () => {
    expect(catalogueDuplicateKey({ name: 'Tuile  TERRE cuite.' })).toBe(catalogueDuplicateKey({ name: 'tuile terre cuite' }));
    // A file without a Type column reads « Pose » as a product: it is still the existing service.
    expect(catalogueDuplicateKey({ name: 'Pose' })).toBe(catalogueDuplicateKey({ name: 'POSE' }));
    expect(catalogueDuplicateKey({ name: 'Pose' })).not.toBe(catalogueDuplicateKey({ name: 'Dépose' }));
  });
});
