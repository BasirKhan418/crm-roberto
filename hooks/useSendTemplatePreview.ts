'use client';

import useSWR from 'swr';

import { fetchJson } from '@/hooks/useCustomFields';

export type SendTemplatePreview = { success: boolean; subject: string | null; body: string | null };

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
