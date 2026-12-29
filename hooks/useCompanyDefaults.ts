'use client';

import useSWR from 'swr';

import type { DocumentNotesKind } from '@/lib/company-settings/document-notes';
import { fetchJson, type ApiError } from '@/hooks/useCustomFields';

type Localized = { en: string | null; fr: string | null };

export type CompanyDefaultsResponse = {
  success: boolean;
  defaults: {
    paymentTermsDays: number;
    paymentTermsText: Localized;
    quoteValidityDays: number;
    defaultVatRate: number;
    allowedVatRates: number[];
    currency: string;
  };
  documentTexts: {
    quoteIntro: Localized;
    quoteFooter: Localized;
    invoiceFooter: Localized;
    legalMentions: Localized;
    termsAndConditions: Localized;
    /** Notes a new quote / invoice / credit note starts with. */
    quoteNotes: Localized;
    invoiceNotes: Localized;
    creditNoteNotes: Localized;
  };
  emailTemplates: {
    quoteSend: { subject: Localized; body: Localized };
    invoiceSend: { subject: Localized; body: Localized };
    priceRequest: { subject: Localized; body: Localized };
    offerAccepted: { subject: Localized; body: Localized };
    offerDeclined: { subject: Localized; body: Localized };
    purchaseOrder: { subject: Localized; body: Localized };
  };
  variables: string[];
};

export const COMPANY_DEFAULTS_KEY = '/api/settings/company-defaults';

/**
 * M02/F5: GET /api/settings/company-defaults (settings:view). Pass `enabled = false` when the user lacks
 * settings:view: forms then keep their built-in defaults (D16: non-admins fall back silently).
 */
export function useCompanyDefaults(enabled = true) {
  const { data, error, isLoading, mutate } = useSWR<CompanyDefaultsResponse>(enabled ? COMPANY_DEFAULTS_KEY : null, fetchJson, {
    revalidateOnFocus: false,
    shouldRetryOnError: false,
  });
  return { data, error: error as ApiError | undefined, isLoading, mutate };
}

/**
 * Client report 27 Dec 2026: the default notes of a new quote / invoice / credit note, for every user who can work on
 * that document (no settings right needed). undefined while loading.
 */
export function useDefaultNotes(kind: DocumentNotesKind, enabled = true): string | null | undefined {
  const { data, error } = useSWR<{ success: boolean; notes: string | null }>(enabled ? `/api/document-notes?kind=${kind}` : null, fetchJson, {
    revalidateOnFocus: false,
    shouldRetryOnError: false,
  });
  return error ? null : data?.notes;
}

/** Date (YYYY-MM-DD) plus a number of days, in UTC like the server default (date + paymentTermsDays). */
export function addDaysIso(isoDate: string, days: number): string {
  const base = new Date(`${isoDate}T00:00:00.000Z`);
  if (Number.isNaN(base.getTime())) return isoDate;
  base.setUTCDate(base.getUTCDate() + days);
  return base.toISOString().slice(0, 10);
}
