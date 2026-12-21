'use client';

import type { TenderResponseStatus } from '@/lib/tenders/response';
import useSWR from 'swr';

import { buildKey, type QueryValue } from '@/hooks/business-query';
import { fetchJson, type ApiError } from '@/hooks/useCustomFields';
import { TENDER_POLLING_STATUSES, type TenderSourceType, type TenderStatus } from '@/lib/tenders/constants';

/** One row of GET /api/tenders (never the lines, the snapshot or the storage key). */
export type TenderListItem = {
  _id: string;
  title: string;
  clientId: string | null;
  projectId: string | null;
  client: { _id: string; name: string } | null;
  original: { fileName: string; mimeType: string; sizeBytes: number; pageCount: number | null };
  sourceType: TenderSourceType;
  status: TenderStatus;
  extraction?: { progress?: number; error?: string | null; attempts?: number };
  stats?: { rowCount?: number; itemCount?: number; sectionCount?: number; issueCount?: number } | null;
  quoteId: string | null;
  validatedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** Client spec 21 Dec 2026 §2.1 / §2.2 (missing on imports made before it). */
  responseStatus?: TenderResponseStatus | null;
  response?: { submissionDeadline?: string | null; projectReference?: string | null; lot?: string | null; siteLocation?: string | null } | null;
};

type ListResponse = { success: boolean; items: TenderListItem[]; pagination: { page: number; limit: number; total: number; totalPages: number } };

/** Poll interval while at least one listed tender is still being extracted. */
export const TENDER_POLL_MS = 2000;

export function isTenderPolling(status: TenderStatus | null | undefined): boolean {
  return Boolean(status && TENDER_POLLING_STATUSES.includes(status));
}

/** M04/F1: GET /api/tenders (status, clientId, projectId, search, page, limit). Refreshes every 2 s while a listed tender extracts. */
export function tendersKey(params: Record<string, QueryValue> = {}) {
  return buildKey('/api/tenders', params);
}

export function useTenders(params: Record<string, QueryValue> = {}, enabled = true) {
  const key = enabled ? tendersKey(params) : null;
  const { data, error, isLoading, mutate } = useSWR<ListResponse>(key, fetchJson, {
    revalidateOnFocus: false,
    keepPreviousData: true,
    refreshInterval: (latest) => (latest?.items.some((item) => isTenderPolling(item.status)) ? TENDER_POLL_MS : 0),
  });
  return { tenders: data?.items ?? [], pagination: data?.pagination ?? null, isLoading, error: error as ApiError | undefined, mutate, key };
}
