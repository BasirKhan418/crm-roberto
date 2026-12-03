'use client';

import useSWR from 'swr';

import { buildKey } from '@/hooks/business-query';
import { fetchJson, type ApiError } from '@/hooks/useCustomFields';
import { THREAD_LIST_REFRESH_MS } from '@/hooks/useProjectThreads';
import { CONVERSATION_REFRESH_MS, MESSAGE_PAGE_SIZE } from '@/hooks/useThreadMessages';
import type { ExternalMessageItem, ExternalPortalItem, MessagePageResponse } from '@/lib/chat/ui-types';

export function externalBasePath(token: string): string {
  return `/api/external/${encodeURIComponent(token)}`;
}

export function externalMessagesPath(token: string, threadId: string): string {
  return `${externalBasePath(token)}/threads/${threadId}/messages`;
}

/**
 * M06/F4: the public portal of a magic link (GET /api/external/[token]: company, project, participant, threads),
 * refreshed every 30 s while valid. An invalid / expired / revoked link answers a neutral 404 and is never retried
 * (each request counts against the 60 / minute limit of the token).
 */
export function useExternalPortal(token: string) {
  const { data, error, isLoading, mutate } = useSWR<{ success: boolean; item: ExternalPortalItem }>(externalBasePath(token), fetchJson, {
    refreshInterval: (latest) => (latest ? THREAD_LIST_REFRESH_MS : 0),
    revalidateOnFocus: true,
    shouldRetryOnError: false,
  });
  const apiError = error as ApiError | undefined;
  return { portal: data?.item ?? null, isLoading, error: apiError, mutate };
}

/** Newest page of an external thread, refreshed every 10 s while open. */
export function useExternalMessages(token: string, threadId: string | null) {
  const { data, error, isLoading, mutate } = useSWR<MessagePageResponse<ExternalMessageItem>>(
    threadId ? buildKey(externalMessagesPath(token, threadId), { limit: MESSAGE_PAGE_SIZE }) : null,
    fetchJson,
    { refreshInterval: CONVERSATION_REFRESH_MS, revalidateOnFocus: true, shouldRetryOnError: false }
  );
  return { page: data ?? null, isLoading, error: error as ApiError | undefined, mutate };
}
