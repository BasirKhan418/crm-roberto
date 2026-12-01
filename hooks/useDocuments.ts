'use client';

import useSWR from 'swr';

import { buildKey, type QueryValue } from '@/hooks/business-query';
import { fetchJson, type ApiError } from '@/hooks/useCustomFields';

export type DocumentVersionItem = { _id: string; version: number; fileName: string; mimeType: string; size: number; uploadedBy: string; uploadedAt: string; note?: string | null; downloadUrl: string };

export type DocumentListItem = {
  _id: string;
  source: 'document' | 'client_attachment';
  readOnly: boolean;
  name: string;
  category?: string | null;
  projectId?: string | null;
  clientId?: string | null;
  currentVersion?: number;
  versions?: DocumentVersionItem[];
  downloadUrl?: string | null;
  updatedAt?: string;
  [key: string]: unknown;
};

type ListResponse = { success: boolean; items: DocumentListItem[]; pagination: { page: number; limit: number; total: number; totalPages: number } };

/** M03/F1: GET /api/documents (projectId, clientId, supplierId, category, search, page, limit). */
export function documentsKey(params: Record<string, QueryValue> = {}) {
  return buildKey('/api/documents', params);
}

export function useDocuments(params: Record<string, QueryValue> = {}, enabled = true) {
  const key = enabled ? documentsKey(params) : null;
  const { data, error, isLoading, mutate } = useSWR<ListResponse>(key, fetchJson, { revalidateOnFocus: false, keepPreviousData: true });
  return { documents: data?.items ?? [], pagination: data?.pagination ?? null, isLoading, error: error as ApiError | undefined, mutate, key };
}

/** GET /api/share-links?resourceType&resourceId. */
export function useShareLinks(resource: { resourceType: string; resourceId: string } | null) {
  const { data, error, isLoading, mutate } = useSWR<{ success: boolean; items: Array<Record<string, unknown>> }>(resource ? buildKey('/api/share-links', resource) : null, fetchJson, { revalidateOnFocus: false });
  return { links: data?.items ?? [], isLoading, error: error as ApiError | undefined, mutate };
}
