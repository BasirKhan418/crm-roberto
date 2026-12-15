'use client';

import useSWR from 'swr';

import { fetchJson } from '@/hooks/useCustomFields';
import type { ContactOverview } from '@/lib/contacts/overview';

/** 360° profile: everything linked to a client or supplier record (null id: not known yet). */
export function useContactOverview(kind: 'clients' | 'suppliers', id: string | null) {
  const { data, error, isLoading, mutate } = useSWR<{ success: boolean; data: ContactOverview }>(id ? `/api/${kind}/${id}/overview` : null, fetchJson, {
    revalidateOnFocus: true,
    shouldRetryOnError: false,
  });
  return { overview: data?.data, error: error as Error | undefined, isLoading, mutate };
}
