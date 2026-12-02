'use client';

import useSWRInfinite from 'swr/infinite';

import { fetchJson, type ApiError } from '@/hooks/useCustomFields';
import { useProjectMediaChanged } from '@/hooks/useProjectMedia';
import { flattenTimelinePages, timelineKey, type TimelinePage } from '@/lib/media/ui-timeline';

export const TIMELINE_PAGE_SIZE = 30;

/**
 * M06/F3: project history (GET /api/projects/[id]/timeline), newest first, cursor-paginated with useSWRInfinite
 * (`{items, nextCursor}`); reloads on notifyProjectMediaChanged.
 */
export function useProjectTimeline(projectId: string | null) {
  const { data, error, isLoading, isValidating, mutate, size, setSize } = useSWRInfinite<TimelinePage>(timelineKey(projectId, TIMELINE_PAGE_SIZE), fetchJson, {
    revalidateOnFocus: false,
    revalidateFirstPage: true,
  });
  useProjectMediaChanged(projectId, () => void mutate());
  const last = data?.[data.length - 1];
  return {
    items: data ? flattenTimelinePages(data) : null,
    hasMore: Boolean(last?.nextCursor),
    loadingMore: isValidating && size > (data?.length ?? 0),
    loadMore: () => setSize(size + 1),
    isLoading,
    error: error as ApiError | undefined,
    mutate,
  };
}
