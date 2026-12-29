'use client';

import useSWR from 'swr';

import { buildKey, type QueryValue } from '@/hooks/business-query';
import { fetchJson, type ApiError } from '@/hooks/useCustomFields';

export type TimeEntryItem = {
  _id: string;
  projectId: string;
  /** Null for an employee without a user account. */
  userId: string | null;
  userName: string | null;
  date: string;
  hours: number;
  note?: string | null;
  billable: boolean;
  /** Absent without projectFinancials. */
  costRateSnapshot?: number | null;
  cost?: number | null;
  editable: boolean;
  /** From an approved clock-in: corrected in Human resources → Working hours. */
  fromShift?: boolean;
  task?: { _id: string; title: string } | null;
  [key: string]: unknown;
};

type ListResponse = {
  success: boolean;
  items: TimeEntryItem[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
  /** Client report 17 Dec 2026 (R1): cost / hoursWithoutRate are absent without projectFinancials. */
  totals: {
    hours: number;
    cost?: number;
    hoursWithoutRate?: number;
    byUser: Array<{ userId: string; userName: string | null; hours: number; cost?: number; hoursWithoutRate?: number }>;
  };
};

/** M03/F1: GET /api/time-entries (projectId, userId=me|id, from, to, page, limit). */
export function timeEntriesKey(params: Record<string, QueryValue> = {}) {
  return buildKey('/api/time-entries', params);
}

export function useTimeEntries(params: Record<string, QueryValue> = {}, enabled = true) {
  const key = enabled ? timeEntriesKey(params) : null;
  const { data, error, isLoading, mutate } = useSWR<ListResponse>(key, fetchJson, { revalidateOnFocus: false, keepPreviousData: true });
  return { entries: data?.items ?? [], totals: data?.totals ?? null, pagination: data?.pagination ?? null, isLoading, error: error as ApiError | undefined, mutate, key };
}
