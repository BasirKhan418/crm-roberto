'use client';

import useSWR from 'swr';

import { buildKey, type QueryValue } from '@/hooks/business-query';
import { fetchJson, type ApiError } from '@/hooks/useCustomFields';

export type DocumentVersionItem = { _id: string; version: number; fileName: string; mimeType: string; size: number; uploadedBy: string; uploadedAt: string; note?: string | null; downloadUrl: string };

type Label = { _id: string; label: string };

export type DocumentListItem = {
  _id: string;
  source: 'document' | 'client_attachment';
  readOnly: boolean;
  name: string;
  category?: string | null;
  categoryId?: string | null;
  projectId?: string | null;
  clientId?: string | null;
  currentVersion?: number;
  versions?: DocumentVersionItem[];
  downloadUrl?: string | null;
  updatedAt?: string;
  versionCount?: number;
  fileName?: string | null;
  mimeType?: string | null;
  size?: number | null;
  updatedBy?: { _id: string; name: string } | null;
  project?: Label | null;
  client?: Label | null;
  supplier?: Label | null;
  [key: string]: unknown;
};

/** GET /api/documents/[id] (M03/F5): versions with uploader names and download URLs. */
export type DocumentDetail = {
  _id: string;
  name: string;
  category: string;
  /** Client spec 21 Dec 2026 §3.7 (null = « Autres »). */
  categoryId: string | null;
  immutable?: boolean;
  projectId: string | null;
  clientId: string | null;
  currentVersion: number;
  versions: Array<DocumentVersionItem & { uploadedByName: string | null }>;
  project: Label | null;
  client: Label | null;
  createdByName: string | null;
  updatedAt?: string;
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

export function useDocument(id: string | null) {
  const { data, error, isLoading, mutate } = useSWR<{ success: boolean; item: DocumentDetail }>(id ? `/api/documents/${id}` : null, fetchJson, { revalidateOnFocus: false });
  return { document: data?.item ?? null, isLoading, error: error as ApiError | undefined, mutate };
}

export type DecisionItem = {
  _id: string;
  title: string;
  decision: string;
  decidedAt: string;
  decidedBy: string | null;
  decidedByName: string | null;
  createdByName: string | null;
  participants: string[];
  relatedDocuments: Array<{ _id: string; name: string }>;
  editable: boolean;
  deletable: boolean;
};

/** GET /api/projects/[id]/decisions (M03/F5). */
export function useDecisions(projectId: string | null) {
  const { data, error, isLoading, mutate } = useSWR<{ success: boolean; items: DecisionItem[] }>(projectId ? `/api/projects/${projectId}/decisions?limit=100` : null, fetchJson, {
    revalidateOnFocus: false,
  });
  return { decisions: data?.items ?? [], isLoading, error: error as ApiError | undefined, mutate };
}

/** GET /api/share-links?resourceType&resourceId. */
export function useShareLinks(resource: { resourceType: string; resourceId: string } | null) {
  const { data, error, isLoading, mutate } = useSWR<{ success: boolean; items: Array<Record<string, unknown>> }>(resource ? buildKey('/api/share-links', resource) : null, fetchJson, { revalidateOnFocus: false });
  return { links: data?.items ?? [], isLoading, error: error as ApiError | undefined, mutate };
}
