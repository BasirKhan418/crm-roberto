import { describe, expect, it } from 'vitest';

import { scheduleTotal, splitSiteAddress, termsErrors, termsFromQuote, termsPayload } from '@/lib/quotes/terms';

describe('quote terms (report v3 I14, I22, I23, C6)', () => {
  it('reads a stored quote into form state', () => {
    const state = termsFromQuote({
      siteAddress: '12 rue des Lilas, L-8077 Bertrange',
      plannedStartDate: new Date('2027-03-01T00:00:00.000Z'),
      plannedEndDate: '2027-04-15T00:00:00.000Z',
      paymentSchedule: [
        { label: 'À la commande', percent: 30 },
        { label: 'Mi-chantier', percent: 40 },
        { label: 'Réception', percent: 30 },
      ],
      retentionPercent: 5,
      retentionMonths: 12,
      billToClientId: 'abc',
    });
    expect(state.plannedStartDate).toBe('2027-03-01');
    expect(state.plannedEndDate).toBe('2027-04-15');
    expect(state.paymentSchedule.map((step) => step.percent)).toEqual(['30', '40', '30']);
    expect(state.retentionPercent).toBe('5');
    expect(state.billToClientId).toBe('abc');
  });

  it('defaults an empty quote', () => {
    const state = termsFromQuote(null);
    expect(state).toMatchObject({ siteAddress: '', plannedStartDate: '', paymentSchedule: [], retentionPercent: '', retentionMonths: '12' });
    expect(termsErrors(state)).toEqual({});
  });

  it('adds up the schedule, with French decimals', () => {
    expect(scheduleTotal({ paymentSchedule: [{ label: '', percent: '33,5' }, { label: '', percent: '66,5' }] })).toBe(100);
    expect(scheduleTotal({ paymentSchedule: [{ label: '', percent: 'x' }, { label: '', percent: '50' }] })).toBe(50);
  });

  // Client spec 21 Dec 2026 §4.1: « % libre » — 10 % is advice (warning), the limit is 100 %.
  it('refuses a schedule that is not 100 %, a bad percentage, dates out of order and a retention over 100 %', () => {
    const base = termsFromQuote(null);
    expect(termsErrors({ ...base, paymentSchedule: [{ label: 'a', percent: '30' }, { label: 'b', percent: '40' }] })).toEqual({
      paymentSchedule: 'quoteTerms.validation.scheduleTotal',
    });
    expect(termsErrors({ ...base, paymentSchedule: [{ label: 'a', percent: '0' }] })).toEqual({ paymentSchedule: 'quoteTerms.validation.schedulePercent' });
    expect(termsErrors({ ...base, plannedStartDate: '2027-05-01', plannedEndDate: '2027-04-01' })).toEqual({ plannedEndDate: 'quoteTerms.validation.endBeforeStart' });
    expect(termsErrors({ ...base, retentionPercent: '12' })).toEqual({});
    expect(termsErrors({ ...base, retentionPercent: '101' })).toEqual({ retentionPercent: 'quoteTerms.validation.retentionRange' });
    expect(termsErrors({ ...base, siteAddress: 'x'.repeat(301) })).toEqual({ siteAddress: 'quoteTerms.validation.siteAddressMax' });
  });

  it('ignores empty schedule rows and builds the payload', () => {
    const payload = termsPayload({
      ...termsFromQuote(null),
      siteAddress: '  Chantier Dupont  ',
      paymentSchedule: [{ label: ' Commande ', percent: '30' }, { label: '', percent: '' }, { label: 'Fin', percent: '70' }],
      retentionPercent: '5',
      retentionMonths: '200',
    });
    expect(payload).toEqual({
      siteAddress: 'Chantier Dupont',
      tenderReference: null,
      tenderLot: null,
      leadTime: null,
      plannedStartDate: null,
      plannedEndDate: null,
      billToClientId: null,
      // §4.1: each step carries its type (guessed from the label when none was chosen); the duration is free.
      paymentSchedule: [{ label: 'Commande', percent: 30, type: 'advance' }, { label: 'Fin', percent: 70, type: 'advance' }],
      retentionPercent: 5,
      retentionMonths: 200,
      globalDiscountPercent: 0,
    });
  });
});

describe('splitSiteAddress (report v3 I13)', () => {
  it('splits a Luxembourg address', () => {
    expect(splitSiteAddress('12 rue des Lilas, L-8077 Bertrange')).toEqual({ street: '12 rue des Lilas', postalCode: '8077', city: 'Bertrange', country: 'LU' });
  });

  it('splits a French address without a country prefix', () => {
    expect(splitSiteAddress('5 avenue Foch\n57000 Metz')).toEqual({ street: '5 avenue Foch', postalCode: '57000', city: 'Metz', country: '' });
  });

  it('splits a postcode written after the street without a comma (client report 17 Dec 2026)', () => {
    expect(splitSiteAddress('12, rue des Exemples L-9999 Exempleville')).toEqual({ street: '12, rue des Exemples', postalCode: '9999', city: 'Exempleville', country: 'LU' });
    expect(splitSiteAddress('5 avenue Foch 57000 Metz')).toEqual({ street: '5 avenue Foch', postalCode: '57000', city: 'Metz', country: '' });
    expect(splitSiteAddress('Route 1234')).toEqual({ street: 'Route 1234', postalCode: '', city: '', country: '' });
  });

  it('keeps an address it cannot place in the street', () => {
    expect(splitSiteAddress('Zone artisanale, lot 4')).toEqual({ street: 'Zone artisanale, lot 4', postalCode: '', city: '', country: '' });
    expect(splitSiteAddress('  ')).toBeNull();
    expect(splitSiteAddress(null)).toBeNull();
  });
});
