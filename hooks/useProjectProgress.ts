'use client';

import useSWR from 'swr';
import useSWRInfinite from 'swr/infinite';

import { sendBusinessRequest } from '@/hooks/business-query';
import { fetchJson, type ApiError } from '@/hooks/useCustomFields';
import type { ProgressMode } from '@/lib/construction/constants';
import type { ProgressSummaryRow } from '@/lib/construction/ui-progress';

/**
 * M07/F1 (agent A): progress of a project (M07/B3 API).
 *  - useProjectProgress: GET /api/projects/[id]/progress/summary?include=settings — ordered work items with
 *    quantities and percent; the money keys (contractValue, completedValue, invoicedValue, notInvoicedValue,
 *    totals.W / CT, cents) are ABSENT without projectFinancials:view; settings.allowProgressOverrun.
 *  - useProgressHistory: GET …/work-items/[workItemId]/progress?page&limit (newest first).
 *  - recordProgress / recordProgressBatch: POST, then the caller mutate()s the summary.
 */
export type ProgressSummaryResponse = {
  success: boolean;
  items: ProgressSummaryRow[];
  totals: { percentComplete: number; itemCount: number; W?: number; CT?: number };
  settings?: { allowProgressOverrun: boolean };
};

export type ProgressEntryView = {
  _id: string;
  workItemId: string;
  mode: ProgressMode;
  inputValue: number;
  cumulativeQuantity: number;
  cumulativePercent: number;
  previousCumulativeQuantity: number;
  recordedAt: string;
  recordedBy: { _id: string; name: string } | null;
  note: string | null;
  mediaIds: string[];
  isCorrection: boolean;
  overrun: boolean;
};

type HistoryPage = { success: boolean; items: ProgressEntryView[]; pagination: { page: number; totalPages: number; total: number } };

export const progressSummaryKey = (projectId: string | null) => (projectId ? `/api/projects/${projectId}/progress/summary?include=settings` : null);

export function useProjectProgress(projectId: string | null) {
  const { data, error, isLoading, mutate } = useSWR<ProgressSummaryResponse>(progressSummaryKey(projectId), fetchJson, { revalidateOnFocus: false });
  return { data: data ?? null, isLoading, error: error as ApiError | undefined, mutate };
}

const HISTORY_PAGE_SIZE = 20;

export function useProgressHistory(projectId: string | null, workItemId: string | null) {
  const { data, error, isLoading, isValidating, mutate, size, setSize } = useSWRInfinite<HistoryPage>(
    (index: number, previous: HistoryPage | null) => {
      if (!projectId || !workItemId) return null;
      if (previous && previous.pagination.page >= previous.pagination.totalPages) return null;
      return `/api/projects/${projectId}/work-items/${workItemId}/progress?page=${index + 1}&limit=${HISTORY_PAGE_SIZE}`;
    },
    fetchJson,
    { revalidateOnFocus: false }
  );
  const last = data?.[data.length - 1];
  return {
    items: data ? data.flatMap((page) => page.items) : null,
    hasMore: Boolean(last && last.pagination.page < last.pagination.totalPages),
    loadingMore: isValidating && size > (data?.length ?? 0),
    loadMore: () => setSize(size + 1),
    isLoading,
    error: error as ApiError | undefined,
    mutate,
  };
}

export function recordProgress(projectId: string, workItemId: string, body: { mode: ProgressMode; value: number; note?: string | null; mediaIds?: string[] }) {
  return sendBusinessRequest<{ entry: ProgressEntryView; workItem: { completedPercent: number } }>(`/api/projects/${projectId}/work-items/${workItemId}/progress`, 'POST', body);
}

export function recordProgressBatch(projectId: string, body: { entries: Array<{ workItemId: string; mode: ProgressMode; value: number }>; note?: string | null }) {
  return sendBusinessRequest<{ entries: ProgressEntryView[] }>(`/api/projects/${projectId}/progress/batch`, 'POST', body);
}
