'use client';

import useSWR from 'swr';

import { fetchJson, type ApiError } from '@/hooks/useCustomFields';
import type { ConstructionDashboardResponse } from '@/lib/construction/dashboard-types';

export type { ConstructionDashboardResponse } from '@/lib/construction/dashboard-types';

export const CONSTRUCTION_DASHBOARD_PATH = '/api/construction/dashboard';
export const CONSTRUCTION_DASHBOARD_REFRESH_MS = 60_000;

export function constructionDashboardKey(query: URLSearchParams | string): string {
  const text = typeof query === 'string' ? query : query.toString();
  return text ? `${CONSTRUCTION_DASHBOARD_PATH}?${text}` : `${CONSTRUCTION_DASHBOARD_PATH}?`;
}

/**
 * M08/F1: GET /api/construction/dashboard keyed by its query (built by lib/construction/dashboard-query.ts from the
 * page URL). Refreshes every 60 s and on focus; keepPreviousData so a filter change never flashes the skeleton.
 * Money keys are optional in the type: the server omits them without projectFinancials:view.
 * `error.status` 403 = no access (feature off or no constructionDashboard:view).
 */
export function useConstructionDashboard(query: URLSearchParams | string, enabled = true) {
  const { data, error, isLoading, isValidating, mutate } = useSWR<ConstructionDashboardResponse>(enabled ? constructionDashboardKey(query) : null, fetchJson, {
    refreshInterval: CONSTRUCTION_DASHBOARD_REFRESH_MS,
    revalidateOnFocus: true,
    keepPreviousData: true,
    shouldRetryOnError: false,
  });
  return { data, error: error as ApiError | undefined, isLoading, isValidating, mutate };
}
