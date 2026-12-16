import { describe, expect, it } from 'vitest';

import { readOcrSupplierName, resolveExpenseDisplayTitle } from '@/lib/expenses/display-label';

describe('resolveExpenseDisplayTitle (client report 16 Dec 2026)', () => {
  it('uses the linked supplier', () => {
    const result = resolveExpenseDisplayTitle({ supplierId: { _id: 's1', fullName: 'Hornbach' } }, 'fr');
    expect(result).toEqual({ title: 'Hornbach', unlinkedSupplierName: null, supplierLinked: true });
  });

  it('resolves a supplier id through the lookup map', () => {
    expect(resolveExpenseDisplayTitle({ supplierId: 's1' }, 'fr', { s1: 'Cactus' }).title).toBe('Cactus');
  });

  it('shows the supplier read on the receipt when none is linked, flagged as to create', () => {
    const result = resolveExpenseDisplayTitle(
      { supplierId: null, ocrExtraction: { supplierName: '  Station  Aral ' }, notes: 'Plein' },
      'fr'
    );
    expect(result).toEqual({ title: 'Station Aral', unlinkedSupplierName: 'Station Aral', supplierLinked: false });
  });

  it('falls back to the notes, then the reference, then the date — never « - »', () => {
    expect(resolveExpenseDisplayTitle({ notes: 'Gasoil chantier\nsecond line' }, 'fr').title).toBe('Gasoil chantier');
    expect(resolveExpenseDisplayTitle({ supplierRef: 'F-12' }, 'fr').title).toBe('Facture F-12');
    expect(resolveExpenseDisplayTitle({ supplierRef: 'F-12' }, 'en').title).toBe('Invoice F-12');
    expect(resolveExpenseDisplayTitle({ expenseDate: '2026-12-16T12:00:00.000Z', status: 'draft' }, 'fr').title).toBe(
      'Brouillon de dépense du 16/12/2026'
    );
    expect(resolveExpenseDisplayTitle({}, 'en').title).toBe('Expense');
  });

  it('reads the OCR supplier name defensively', () => {
    expect(readOcrSupplierName(null)).toBe('');
    expect(readOcrSupplierName({ supplierName: 42 })).toBe('');
    expect(readOcrSupplierName({ supplierName: 'Leroy Merlin' })).toBe('Leroy Merlin');
  });
});
