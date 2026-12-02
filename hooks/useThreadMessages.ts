'use client';

import useSWR from 'swr';

import { buildKey } from '@/hooks/business-query';
import { fetchJson, type ApiError } from '@/hooks/useCustomFields';
import type { InternalMessageItem, MessagePageResponse } from '@/lib/chat/ui-types';

/** Open conversation polling (M06 §6 F4). */
export const CONVERSATION_REFRESH_MS = 10_000;
export const MESSAGE_PAGE_SIZE = 30;

export function threadMessagesPath(projectId: string, threadId: string): string {
  return `/api/projects/${projectId}/threads/${threadId}/messages`;
}

/**
 * M06/F4: newest page of a thread (cursor API: { items (chronological), pagination: { limit, hasMore, nextBefore } }),
 * refreshed every 10 s while the conversation is open. Older pages are fetched on demand with `fetchOlderMessages`.
 */
export function useThreadMessages(projectId: string | null, threadId: string | null) {
  const key = projectId && threadId ? buildKey(threadMessagesPath(projectId, threadId), { limit: MESSAGE_PAGE_SIZE }) : null;
  const { data, error, isLoading, mutate } = useSWR<MessagePageResponse<InternalMessageItem>>(key, fetchJson, {
    refreshInterval: CONVERSATION_REFRESH_MS,
    revalidateOnFocus: true,
  });
  return { page: data ?? null, isLoading, error: error as ApiError | undefined, mutate };
}

/** One older page (?before=<nextBefore>). Throws ApiError like the SWR fetcher. */
export function fetchOlderMessages<T>(path: string, before: string): Promise<MessagePageResponse<T>> {
  return fetchJson<MessagePageResponse<T>>(buildKey(path, { before, limit: MESSAGE_PAGE_SIZE }));
}
