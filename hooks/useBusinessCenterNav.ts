'use client';

import useSWR from 'swr';

import { fetchJson } from '@/hooks/useCustomFields';
import type { BusinessCenterNavItem } from '@/lib/business-center/nav';

/** M03/F1: Business Center sidebar entries + the Tasks badge (GET /api/sidebar). Refreshes every minute. */
export function useBusinessCenterNav(enabled = true) {
  const { data, mutate } = useSWR<{ success: boolean; items: BusinessCenterNavItem[] }>(enabled ? '/api/sidebar' : null, fetchJson, {
    revalidateOnFocus: true,
    refreshInterval: 60_000,
    shouldRetryOnError: false,
  });
  return { items: data?.items ?? [], mutate };
}
