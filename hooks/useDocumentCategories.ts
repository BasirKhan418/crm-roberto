'use client';

import useSWR from 'swr';

import { fetchJson } from '@/hooks/useCustomFields';

export type DocumentCategoryScope = 'company' | 'project';
export type DocumentCategoryItem = { _id: string; scope: DocumentCategoryScope; label: string; name: string | null; systemKey: string | null; parentId: string | null; order: number; documentCount: number };
type Response = { success: boolean; items: DocumentCategoryItem[]; uncategorised: number; total: number };

/** Client spec 21 Dec 2026 §3.7: GET /api/document-categories (area + optional project for the counts). */
export function useDocumentCategories(scope: DocumentCategoryScope, projectId?: string | null, enabled = true) {
  const key = enabled ? `/api/document-categories?scope=${scope}${projectId ? `&projectId=${projectId}` : ''}` : null;
  const { data, error, isLoading, mutate } = useSWR<Response>(key, fetchJson, { revalidateOnFocus: false, keepPreviousData: true });
  return { categories: data?.items ?? [], uncategorised: data?.uncategorised ?? 0, total: data?.total ?? 0, isLoading, error, mutate };
}

/** Top-level categories, each with its children (in order). */
export function categoryTree(items: DocumentCategoryItem[]) {
  const roots = items.filter((item) => !item.parentId);
  return roots.map((root) => {
    const children = items.filter((item) => item.parentId === root._id);
    return { ...root, children, totalCount: root.documentCount + children.reduce((sum, child) => sum + child.documentCount, 0) };
  });
}
