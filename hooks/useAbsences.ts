'use client';

import useSWR, { useSWRConfig } from 'swr';

import { buildKey, type QueryValue } from '@/hooks/business-query';
import { fetchJson, type ApiError } from '@/hooks/useCustomFields';
import type { AbsenceStatus, AbsenceType } from '@/lib/absences/constants';

/** An absence request as returned by /api/absences (the attachment's storage key never reaches the browser). */
export type AbsenceItem = {
  _id: string;
  userId: string;
  user: { _id: string; name: string } | null;
  type: AbsenceType;
  startDate: string;
  endDate: string;
  halfDayStart: boolean;
  halfDayEnd: boolean;
  workingDays: number;
  reason: string;
  attachment: { fileName: string; mimeType: string } | null;
  status: AbsenceStatus;
  reviewedBy: { _id: string; name: string } | null;
  reviewedAt: string | null;
  reviewNote: string;
  createdBy: string;
  createdAt: string | null;
};

export type AbsenceConflictItem = { assignmentId: string; projectId: string; projectNumber: string; projectName: string; date: string; from: string; to: string };

type ListResponse = { success: boolean; items: AbsenceItem[]; pagination: { page: number; limit: number; total: number; totalPages: number } };

/** M05/F2: GET /api/absences (scope mine | team, status, type, from, to, userId, page, limit). */
export function useAbsences(params: Record<string, QueryValue>, enabled = true) {
  const key = enabled ? buildKey('/api/absences', params) : null;
  const { data, error, isLoading, mutate } = useSWR<ListResponse>(key, fetchJson, { revalidateOnFocus: false, keepPreviousData: true });
  return { absences: data?.items ?? [], pagination: data?.pagination ?? null, isLoading, error: error as ApiError | undefined, mutate };
}

/** Revalidates every absence list and the planning (availability changes with an approval). */
export function useRefreshAbsences() {
  const { mutate } = useSWRConfig();
  return () => mutate((key) => typeof key === 'string' && (key.startsWith('/api/absences') || key.startsWith('/api/planning')));
}
