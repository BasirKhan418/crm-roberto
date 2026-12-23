/** Test report v3 I27: the work and condition rows of the quote PDF, and its percent format. */
import { describe, expect, it } from 'vitest';

import { quoteConditionRows, quoteScheduleRows, quoteWorkRows, type QuotePdfQuote } from '@/lib/pdf/QuotePdfTemplate';
import { formatPdfPercent } from '@/lib/pdf/pdf-format';

const base: QuotePdfQuote = {
  quoteNumber: 'D-2026-0001',
  date: '2026-12-15T12:00:00.000Z',
  status: 'draft',
  clientSnapshot: { fullName: 'Jean Dupont' },
  lineItems: [],
  totalExcludingTaxBeforeDiscount: 0,
  totalDiscountExcludingTax: 0,
  totalExcludingTax: 0,
  totalVat: 0,
  totalIncludingTax: 0,
};
const workLabels = { subject: 'Objet', tenderReference: 'Réf. AO', tenderLot: 'Lot', siteAddress: 'Chantier', plannedDates: 'Dates', datesFrom: 'du', datesTo: 'au', billTo: 'Facturer à' };
const conditionLabels = { paymentTerms: 'Paiement', retention: 'Retenue', retentionReleased: 'libérée après', months: 'mois', validity: 'Validité', validUntil: "jusqu'au" };

describe('quote PDF rows', () => {
  it('formats percentages per locale', () => {
    expect(formatPdfPercent(17, 'fr')).toBe('17 %');
    expect(formatPdfPercent(5.5, 'fr')).toBe('5,5 %');
    expect(formatPdfPercent(17, 'en')).toBe('17%');
  });

  it('prints only the work rows that are set', () => {
    expect(quoteWorkRows(base, workLabels)).toEqual([]);
    const rows = quoteWorkRows(
      {
        ...base,
        subject: ' Extension de maison ',
        tenderReference: 'TIL-2026-08',
        tenderLot: 'Lot 8',
        siteAddress: '12 rue des Lilas, L-8077 Bertrange',
        plannedStartDate: '2027-03-01T00:00:00.000Z',
        billToSnapshot: { fullName: 'Syndic Horizon', address: '3 place Guillaume, Luxembourg' },
      },
      workLabels
    );
    expect(rows.map((row) => row.label)).toEqual(['Objet', 'Réf. AO', 'Lot', 'Chantier', 'Dates', 'Facturer à']);
    expect(rows[0].value).toBe('Extension de maison');
    expect(rows[4].value).toBe('du 01/03/2027');
    expect(rows[5].value).toContain('Syndic Horizon');
  });

  it('prints the schedule, the retention and the validity date', () => {
    const quote = {
        ...base,
        totalIncludingTax: 10001,
        paymentTerms: 'Virement à 30 jours',
        paymentSchedule: [{ label: 'à la commande', percent: 30 }, { label: 'à mi-chantier', percent: 40 }, { label: 'à la réception', percent: 30 }, { label: 'vide', percent: 0 }],
        retentionPercent: 5,
        retentionMonths: 12,
        validityDays: 90,
    };
    const rows = quoteConditionRows(quote, 'fr', conditionLabels);
    expect(rows.map((row) => row.label)).toEqual(['Paiement', 'Retenue', 'Validité']);
    // Client list 23 Dec 2026 §2: one row per step with its amount; the last one takes the rounding.
    expect(quoteScheduleRows(quote, 'fr')).toEqual([
      { label: 'à la commande', percent: '30\u00a0%', amount: '30,00 €' },
      { label: 'à mi-chantier', percent: '40\u00a0%', amount: '40,00 €' },
      { label: 'à la réception', percent: '30\u00a0%', amount: '30,01 €' },
    ]);
    expect(rows[1].value).toBe('5 %, libérée après 12 mois');
    // 90 days configured: 90 days printed.
    expect(rows[2].value).toBe("jusqu'au 15/03/2027");
  });

  it('always prints the validity, even with no other condition', () => {
    expect(quoteConditionRows(base, 'en', conditionLabels).map((row) => row.label)).toEqual(['Validité']);
  });
});
