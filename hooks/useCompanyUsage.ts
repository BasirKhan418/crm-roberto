'use client';

import useSWR from 'swr';

import type { UsageOverview } from '@/components/usage/usage-meters';
import { fetchJson, type ApiError } from '@/hooks/useCustomFields';

/** M06/F5: GET /api/settings/usage (settings:view). Pass enabled=false to skip the request (no permission). */
export function useCompanyUsage(enabled: boolean) {
  const { data, error, isLoading, mutate } = useSWR<{ success: boolean; item: UsageOverview }>(enabled ? '/api/settings/usage' : null, fetchJson, { revalidateOnFocus: false });
  return { overview: data?.item ?? null, isLoading, error: error as ApiError | undefined, mutate };
}

/** M06/F5: GET /api/admin/companies/[id]/quotas (Super Admin session). */
export function useAdminCompanyQuotas(companyId: string | null) {
  const { data, error, isLoading, mutate } = useSWR<{ success: boolean; item: UsageOverview }>(companyId ? `/api/admin/companies/${companyId}/quotas` : null, fetchJson, {
    revalidateOnFocus: false,
  });
  return { overview: data?.item ?? null, isLoading, error: error as ApiError | undefined, mutate };
}
