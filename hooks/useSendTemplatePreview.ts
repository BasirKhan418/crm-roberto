'use client';

import useSWR from 'swr';

import { fetchJson } from '@/hooks/useCustomFields';

export type SendTemplatePreview = {
  success: boolean;
  subject: string | null;
  body: string | null;
  /** Quotes only (test report C8): the company details the quote would show empty. */
  missingCompanyInfo?: Array<'phone' | 'address' | 'vatNumber'>;
  /** Quotes only (v3 C11): total ≤ 0 → sending is refused; articles without a price → warning. */
  zeroTotal?: boolean;
  unpricedLines?: number;
  /** Quotes only (v3 I25): subject of the quote and the manager's name, for the default message. */
  quoteSubject?: string | null;
  senderName?: string | null;
};

/**
 * M02/F5: the company's send email template rendered for one quote / invoice
 * (GET /api/{quotes|invoices}/[id]/send?locale=). Fetched only while the send modal is open. Errors are
 * ignored on purpose: without a template the modal keeps its built-in default texts.
 */
export function useSendTemplatePreview(kind: 'quotes' | 'invoices', id: string | null | undefined, locale: 'en' | 'fr', enabled: boolean) {
  const key = enabled && id ? `/api/${kind}/${id}/send?locale=${locale}` : null;
  const { data } = useSWR<SendTemplatePreview>(key, fetchJson, { revalidateOnFocus: false, shouldRetryOnError: false });
  return data ?? null;
}

/**
 * Test report C8 / v3: the send checks of a quote (company details shown empty, 0 € total, lines without a price,
 * subject and manager's name), from the same GET as the template preview (one request, shared by SWR). Fetched
 * while the send modal is open, whatever the template. Null until loaded.
 */
export function useQuoteSendCheck(id: string | null | undefined, locale: 'en' | 'fr', enabled: boolean) {
  const key = enabled && id ? `/api/quotes/${id}/send?locale=${locale}` : null;
  const { data } = useSWR<SendTemplatePreview>(key, fetchJson, { revalidateOnFocus: false, shouldRetryOnError: false });
  return data ?? null;
}
