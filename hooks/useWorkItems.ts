'use client';

import useSWR from 'swr';

import { fetchJson, type ApiError } from '@/hooks/useCustomFields';
import type { WorkItemView } from '@/lib/projects/serialize-work-item';

/** M04/F4: GET /api/projects/[id]/work-items (ordered; money keys absent without projectFinancials). */
export function useWorkItems(projectId: string | null) {
  const { data, error, isLoading, mutate } = useSWR<{ success: boolean; items: WorkItemView[]; total: number }>(
    projectId ? `/api/projects/${projectId}/work-items` : null,
    fetchJson,
    { revalidateOnFocus: false }
  );
  return { items: data?.items ?? null, total: data?.total ?? 0, isLoading, error: error as ApiError | undefined, mutate };
}
