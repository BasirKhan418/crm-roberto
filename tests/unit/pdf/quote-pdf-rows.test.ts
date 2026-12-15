/** Test report v3 I27: the work and condition rows of the quote PDF, and its percent format. */
import { describe, expect, it } from 'vitest';

import { quoteConditionRows, quoteWorkRows, type QuotePdfQuote } from '@/lib/pdf/QuotePdfTemplate';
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
const workLabels = { subject: 'Objet', siteAddress: 'Chantier', plannedDates: 'Dates', datesFrom: 'du', datesTo: 'au', billTo: 'Facturer à' };
const conditionLabels = { paymentTerms: 'Paiement', schedule: 'Échéancier', retention: 'Retenue', retentionReleased: 'libérée après', months: 'mois', validity: 'Validité', validUntil: "jusqu'au" };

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
        siteAddress: '12 rue des Lilas, L-8077 Bertrange',
        plannedStartDate: '2027-03-01T00:00:00.000Z',
        billToSnapshot: { fullName: 'Syndic Horizon', address: '3 place Guillaume, Luxembourg' },
      },
      workLabels
    );
    expect(rows.map((row) => row.label)).toEqual(['Objet', 'Chantier', 'Dates', 'Facturer à']);
    expect(rows[0].value).toBe('Extension de maison');
    expect(rows[2].value).toBe('du 01/03/2027');
    expect(rows[3].value).toContain('Syndic Horizon');
  });

  it('prints the schedule, the retention and the validity date', () => {
    const rows = quoteConditionRows(
      {
        ...base,
        paymentTerms: 'Virement à 30 jours',
        paymentSchedule: [{ label: 'à la commande', percent: 30 }, { label: 'à mi-chantier', percent: 40 }, { label: 'à la réception', percent: 30 }, { label: 'vide', percent: 0 }],
        retentionPercent: 5,
        retentionMonths: 12,
        validityDays: 30,
      },
      'fr',
      conditionLabels
    );
    expect(rows.map((row) => row.label)).toEqual(['Paiement', 'Échéancier', 'Retenue', 'Validité']);
    expect(rows[1].value).toBe('30 % à la commande · 40 % à mi-chantier · 30 % à la réception');
    expect(rows[2].value).toBe('5 %, libérée après 12 mois');
    expect(rows[3].value).toBe("jusqu'au 14/01/2027");
  });

  it('always prints the validity, even with no other condition', () => {
    expect(quoteConditionRows(base, 'en', conditionLabels).map((row) => row.label)).toEqual(['Validité']);
  });
});
