'use client';

import useSWR from 'swr';

import { buildKey } from '@/hooks/business-query';
import { fetchJson, type ApiError } from '@/hooks/useCustomFields';
import type { ParticipantItem } from '@/lib/chat/ui-types';

export function projectParticipantsKey(projectId: string | null): string | null {
  return projectId ? buildKey(`/api/projects/${projectId}/external-participants`, { limit: 100 }) : null;
}

/** M06/F4: GET /api/projects/[id]/external-participants (never a token; the link is shown once after invite / renew). */
export function useProjectParticipants(projectId: string | null) {
  const { data, error, isLoading, mutate } = useSWR<{ success: boolean; items: ParticipantItem[] }>(projectParticipantsKey(projectId), fetchJson, {
    revalidateOnFocus: false,
  });
  return { participants: data?.items ?? null, isLoading, error: error as ApiError | undefined, mutate };
}
