'use client';

import useSWR from 'swr';

import { fetchJson, type ApiError } from '@/hooks/useCustomFields';
import type { MyWork } from '@/lib/me/work';

export const MY_WORK_TODAY_KEY = '/api/me/work/today';

/** M05/F3: GET /api/me/work/today (the caller's own day; no money keys, M05-D31). */
export function useMyWorkToday(enabled = true) {
  const { data, error, isLoading, mutate } = useSWR<MyWork & { success: boolean }>(enabled ? MY_WORK_TODAY_KEY : null, fetchJson, {
    revalidateOnFocus: true,
    keepPreviousData: true,
  });
  return { work: data ?? null, isLoading, error: error as ApiError | undefined, mutate };
}
