'use client';

import useSWR from 'swr';

import { fetchJson, type ApiError } from '@/hooks/useCustomFields';
import type { ProjectListItem } from '@/hooks/useProjects';

export type ProjectSummary = {
  project: ProjectListItem;
  counts: { quotes: number; invoices: number; expenses: number; documents: number; openTasks: number; upcomingEvents: number; tasks?: number };
  links: { quotes: Array<Record<string, unknown>>; invoices: Array<Record<string, unknown>>; expenses: Array<Record<string, unknown>>; attachments: Array<Record<string, unknown>> };
  /** Absent without projectFinancials. */
  totals?: { quotesExclTax: number; invoicesExclTax: number; expensesExclTax: number };
};

/** M03/F1: GET /api/projects/[id] (detail) and GET /api/projects/[id]/summary. */
export function useProject(id: string | null) {
  const detail = useSWR<{ success: boolean; item: ProjectListItem }>(id ? `/api/projects/${id}` : null, fetchJson, { revalidateOnFocus: false });
  const summary = useSWR<{ success: boolean; item: ProjectSummary }>(id ? `/api/projects/${id}/summary` : null, fetchJson, { revalidateOnFocus: false });
  return {
    project: detail.data?.item ?? null,
    summary: summary.data?.item ?? null,
    isLoading: detail.isLoading,
    error: (detail.error ?? summary.error) as ApiError | undefined,
    mutate: async () => {
      await Promise.all([detail.mutate(), summary.mutate()]);
    },
  };
}
