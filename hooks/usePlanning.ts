'use client';

import useSWR, { useSWRConfig } from 'swr';

import { buildKey } from '@/hooks/business-query';
import { fetchJson, type ApiError } from '@/hooks/useCustomFields';
import type { PlanningResult } from '@/lib/planning/build-planning';
import type { PlanningGranularity } from '@/lib/planning/constants';

export type PlanningQueryParams = {
  from: string;
  to: string;
  granularity: PlanningGranularity;
  supervisorId?: string | null;
  status?: string | null;
  /** Test report v3 C3: filter on a step of the chantier journey. */
  step?: string | null;
  search?: string | null;
};

type PlanningResponse = PlanningResult & { success: boolean };

export function planningKey(params: PlanningQueryParams): string {
  return buildKey('/api/planning', params);
}

/**
 * M05/F1: GET /api/planning (SWR key = URL with sorted params). keepPreviousData keeps the last grid on screen while
 * the next period loads, so navigating does not flicker to a skeleton.
 */
export function usePlanning(params: PlanningQueryParams, enabled = true) {
  const key = enabled ? planningKey(params) : null;
  const { data, error, isLoading, isValidating, mutate } = useSWR<PlanningResponse>(key, fetchJson, {
    revalidateOnFocus: false,
    keepPreviousData: true,
  });
  return { planning: data ?? null, isLoading, isValidating, error: error as ApiError | undefined, mutate };
}

/** Revalidates every cached planning range (after an assignment is created elsewhere on the page). */
export function useRefreshPlanning() {
  const { mutate } = useSWRConfig();
  return () => mutate((key) => typeof key === 'string' && key.startsWith('/api/planning'));
}
