'use client';

/**
 * SWR hooks of the Super Admin trial / registration / commercial screens (admin session cookie; routes of class "admin").
 * Types come from the repositories as type-only imports: every date is already an ISO string in these payloads.
 */
import useSWR from 'swr';

import type { CommercialDashboard } from '@/db/repository/commercial-metrics';
import type { RegistrationView } from '@/db/repository/registration';
import { ApiError, fetchJson } from '@/hooks/useCustomFields';
import type { PlatformSettingsView } from '@/lib/trial/config';

const swrOptions = { revalidateOnFocus: false } as const;

export type { CommercialDashboard, PlatformSettingsView, RegistrationView };

export function usePlatformSettings() {
  const { data, error, isLoading, mutate } = useSWR<{ success: boolean; item: PlatformSettingsView }>('/api/admin/platform-settings', fetchJson, swrOptions);
  return { settings: data?.item ?? null, isLoading, error: error as ApiError | undefined, mutate };
}

export type RegistrationsPage = {
  success: boolean;
  items: RegistrationView[];
  pagination: { page: number; limit: number; total: number; pages: number };
  pendingApproval: number;
};

export function useAdminRegistrations(status: string, page: number) {
  const params = new URLSearchParams({ page: String(page) });
  if (status && status !== 'all') params.set('status', status);
  const { data, error, isLoading, mutate } = useSWR<RegistrationsPage>(`/api/admin/registrations?${params.toString()}`, fetchJson, { ...swrOptions, keepPreviousData: true });
  return { rows: data?.items ?? [], pagination: data?.pagination ?? null, pendingApproval: data?.pendingApproval ?? 0, isLoading, error: error as ApiError | undefined, mutate };
}

export function useCommercialDashboard() {
  const { data, error, isLoading, mutate } = useSWR<{ success: boolean; item: CommercialDashboard }>('/api/admin/commercial', fetchJson, swrOptions);
  return { dashboard: data?.item ?? null, isLoading, error: error as ApiError | undefined, mutate };
}
