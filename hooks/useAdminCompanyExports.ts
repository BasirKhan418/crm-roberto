'use client';

/**
 * M10/F1: SWR hook of the Super Admin "Data export" panel (GET /api/admin/companies/[id]/exports, admin session).
 * Polls every 5 s while an export is queued or running (lib/exports/export-ui.ts exportRefreshInterval).
 */
import useSWR from 'swr';

import { ApiError, fetchJson } from '@/hooks/useCustomFields';
import { exportRefreshInterval, type ExportUiStatus } from '@/lib/exports/export-ui';

export type AdminCompanyExport = {
  id: string;
  status: ExportUiStatus;
  includeFiles: boolean;
  sizeBytes: number;
  counts: Record<string, number>;
  totalDocuments: number;
  checksumSha256: string | null;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
  expiresAt: string | null;
  requestedBy: { id: string; name: string | null; email: string | null };
};

type ListResponse = { success: boolean; items: AdminCompanyExport[] };

export function adminCompanyExportsKey(companyId: string | null): string | null {
  return companyId ? `/api/admin/companies/${companyId}/exports` : null;
}

export function useAdminCompanyExports(companyId: string | null) {
  const { data, error, isLoading, mutate } = useSWR<ListResponse>(adminCompanyExportsKey(companyId), fetchJson, {
    revalidateOnFocus: false,
    refreshInterval: (latest) => exportRefreshInterval(latest?.items),
  });
  return { items: data?.items ?? [], isLoading, error: error as ApiError | undefined, mutate };
}
