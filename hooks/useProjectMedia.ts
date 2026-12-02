'use client';

import { useEffect } from 'react';
import useSWR from 'swr';
import useSWRInfinite from 'swr/infinite';

import { buildKey } from '@/hooks/business-query';
import { fetchJson, type ApiError } from '@/hooks/useCustomFields';
import { hasPendingMedia, uniqueById, type MediaItem } from '@/lib/media/ui-gallery';

/** One page of the Photos grid (60 thumbnails = the M06 §7 T7 LCP scenario). */
export const MEDIA_PAGE_SIZE = 60;
/** Poll interval while an item still waits for its derivatives (inline processing on the test server, a worker in production). */
export const MEDIA_PENDING_POLL_MS = 4000;

export type MediaFilters = { phase?: string; category?: string; workItemId?: string };

type MediaListResponse = { success: boolean; items: MediaItem[]; pagination: { page: number; limit: number; total: number; totalPages: number } };

/** URL of one page of GET /api/projects/[id]/media (sorted params, so identical filters share one cache entry). */
export function projectMediaKey(projectId: string, filters: MediaFilters, page: number): string {
  return buildKey(`/api/projects/${projectId}/media`, { ...filters, page, limit: MEDIA_PAGE_SIZE });
}

// ── change notifications (uploader → Photos + History, possibly in other components) ─────────────────────────────

const MEDIA_CHANGED_EVENT = 'roby:project-media-changed';

/** Tells every mounted media list / timeline of this project to reload (after an upload, edit or delete). */
export function notifyProjectMediaChanged(projectId: string) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(MEDIA_CHANGED_EVENT, { detail: { projectId } }));
}

/** Calls `onChange` when notifyProjectMediaChanged(projectId) fires. */
export function useProjectMediaChanged(projectId: string | null, onChange: () => void) {
  useEffect(() => {
    if (!projectId) return;
    const handler = (event: Event) => {
      if ((event as CustomEvent<{ projectId?: string }>).detail?.projectId === projectId) onChange();
    };
    window.addEventListener(MEDIA_CHANGED_EVENT, handler);
    return () => window.removeEventListener(MEDIA_CHANGED_EVENT, handler);
  }, [projectId, onChange]);
}

// ── list ─────────────────────────────────────────────────────────────────────

/**
 * M06/F3: media of a project, newest capture first, page by page (useSWRInfinite, "Load more"). Polls while an item
 * is still processing, and reloads on notifyProjectMediaChanged.
 */
export function useProjectMedia(projectId: string | null, filters: MediaFilters) {
  const { data, error, isLoading, isValidating, mutate, size, setSize } = useSWRInfinite<MediaListResponse>(
    (index, previous: MediaListResponse | null) => {
      if (!projectId) return null;
      if (previous && index + 1 > previous.pagination.totalPages) return null;
      return projectMediaKey(projectId, filters, index + 1);
    },
    fetchJson,
    {
      revalidateOnFocus: false,
      revalidateFirstPage: true,
      refreshInterval: (pages?: MediaListResponse[]) => (hasPendingMedia((pages ?? []).flatMap((page) => page.items)) ? MEDIA_PENDING_POLL_MS : 0),
    }
  );
  useProjectMediaChanged(projectId, () => void mutate());
  const items = uniqueById((data ?? []).flatMap((page) => page.items));
  const last = data?.[data.length - 1];
  const total = data?.[0]?.pagination.total ?? 0;
  const hasMore = Boolean(last && last.pagination.page < last.pagination.totalPages);
  const loadingMore = isValidating && size > (data?.length ?? 0);
  return {
    items: data ? items : null,
    total,
    hasMore,
    loadingMore,
    loadMore: () => setSize(size + 1),
    isLoading,
    error: error as ApiError | undefined,
    mutate,
  };
}

/** One media item (deep link to an item that is not among the loaded pages). */
export function useProjectMediaItem(projectId: string | null, mediaId: string | null) {
  const { data, error, isLoading, mutate } = useSWR<{ success: boolean; item: MediaItem }>(projectId && mediaId ? `/api/projects/${projectId}/media/${mediaId}` : null, fetchJson, {
    revalidateOnFocus: false,
    shouldRetryOnError: false,
  });
  return { item: data?.item ?? null, isLoading, error: error as ApiError | undefined, mutate };
}
