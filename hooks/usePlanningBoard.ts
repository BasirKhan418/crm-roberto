'use client';

import useSWR from 'swr';

import { buildKey } from '@/hooks/business-query';
import { fetchJson, type ApiError } from '@/hooks/useCustomFields';
import type { BoardResult } from '@/lib/planning/board';

export const PLANNING_BOARD_PREFIX = '/api/planning/board';

/** Universal Planning spec: GET /api/planning/board for the visible range (≤ 42 days). */
export function usePlanningBoard(range: { from: string; to: string } | null) {
  const key = range ? buildKey(PLANNING_BOARD_PREFIX, { from: range.from, to: range.to }) : null;
  const { data, error, isLoading, mutate } = useSWR<BoardResult & { success: boolean }>(key, fetchJson, { revalidateOnFocus: false, keepPreviousData: true });
  return { board: data ?? null, isLoading, error: error as ApiError | undefined, mutate };
}
