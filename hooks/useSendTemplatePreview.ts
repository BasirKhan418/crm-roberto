'use client';

import useSWR from 'swr';

import { fetchJson } from '@/hooks/useCustomFields';

export type SendTemplatePreview = {
  success: boolean;
  subject: string | null;
  body: string | null;
  /** Quotes only (test report C8): the company details the quote would show empty. */
  missingCompanyInfo?: Array<'phone' | 'address' | 'vatNumber'>;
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
 * Test report C8: the company details a quote would show empty, from the same GET as the template preview
 * (one request, shared by SWR). Fetched while the send modal is open, whatever the template.
 */
export function useQuoteSendCheck(id: string | null | undefined, locale: 'en' | 'fr', enabled: boolean) {
  const key = enabled && id ? `/api/quotes/${id}/send?locale=${locale}` : null;
  const { data } = useSWR<SendTemplatePreview>(key, fetchJson, { revalidateOnFocus: false, shouldRetryOnError: false });
  return data?.missingCompanyInfo ?? [];
}
