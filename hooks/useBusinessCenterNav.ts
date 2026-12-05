'use client';

import useSWR from 'swr';

import { fetchJson } from '@/hooks/useCustomFields';
import type { BusinessCenterNavItem } from '@/lib/business-center/nav';

/** M03/F1: Business Center sidebar entries + the Tasks badge (GET /api/sidebar). Refreshes every minute. */
export function useBusinessCenterNav(enabled = true) {
  const { data, error, mutate } = useSWR<{ success: boolean; items: BusinessCenterNavItem[] }>(enabled ? '/api/sidebar' : null, fetchJson, {
    revalidateOnFocus: true,
    refreshInterval: 60_000,
    shouldRetryOnError: false,
  });
  // ready: an answer (or an error) arrived, so the sidebar can stop showing placeholders. SWR keeps the last answer
  // across page changes, so this is only false on the very first load.
  return { items: data?.items ?? [], ready: !enabled || data !== undefined || error !== undefined, mutate };
}
