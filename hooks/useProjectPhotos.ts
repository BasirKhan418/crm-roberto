'use client';

import useSWR from 'swr';

import { buildKey } from '@/hooks/business-query';
import { fetchJson, type ApiError } from '@/hooks/useCustomFields';

export type ProjectPhotoItem = {
  _id: string;
  kind: string;
  title: string | null;
  comment: string | null;
  hasThumbnail: boolean;
  urls: { original: string | null; display: string | null; thumb: string | null };
  processingStatus: 'pending' | 'ready' | 'failed';
  capturedAt: string | null;
  sharedExternally: boolean;
};

type PhotoPage = { success: boolean; items: ProjectPhotoItem[]; pagination: { page: number; limit: number; total: number; totalPages: number } };

/** M06/F4: project photos for the "Share project photos" picker (GET /api/projects/[id]/media?kind=photo, newest first). */
export function useProjectPhotos(projectId: string | null, page: number) {
  const { data, error, isLoading, mutate } = useSWR<PhotoPage>(projectId ? buildKey(`/api/projects/${projectId}/media`, { kind: 'photo', limit: 60, page }) : null, fetchJson, {
    revalidateOnFocus: false,
    keepPreviousData: true,
  });
  return { photos: data?.items ?? null, totalPages: data?.pagination.totalPages ?? 0, isLoading, error: error as ApiError | undefined, mutate };
}
