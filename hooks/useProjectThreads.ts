'use client';

import useSWR from 'swr';

import { buildKey } from '@/hooks/business-query';
import { fetchJson, type ApiError } from '@/hooks/useCustomFields';
import type { ThreadItem } from '@/lib/chat/ui-types';

/** Thread list polling (M06 §6 F4: no websockets in this milestone). */
export const THREAD_LIST_REFRESH_MS = 30_000;

export function projectThreadsKey(projectId: string | null, includeArchived = false): string | null {
  return projectId ? buildKey(`/api/projects/${projectId}/threads`, { limit: 100, includeArchived: includeArchived ? '1' : undefined }) : null;
}

/**
 * M06/F4: GET /api/projects/[id]/threads (visible threads, newest activity first, with the caller's unreadCount),
 * refreshed every 30 s.
 */
export function useProjectThreads(projectId: string | null, includeArchived = false) {
  const { data, error, isLoading, mutate } = useSWR<{ success: boolean; items: ThreadItem[] }>(projectThreadsKey(projectId, includeArchived), fetchJson, {
    refreshInterval: THREAD_LIST_REFRESH_MS,
    revalidateOnFocus: true,
    keepPreviousData: true,
  });
  return { threads: data?.items ?? null, isLoading, error: error as ApiError | undefined, mutate };
}
