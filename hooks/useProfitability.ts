'use client';

import useSWR from 'swr';

import { buildKey } from '@/hooks/business-query';
import { fetchJson, type ApiError } from '@/hooks/useCustomFields';
import type { ProfitabilityResult } from '@/lib/profitability/compute';

export type ProfitabilityGroupBy = 'project' | 'client' | 'month';
export type ProfitabilityRowItem = ProfitabilityResult & { key: string; label: string; number?: string; clientName?: string | null; projectCount: number };
export type ProjectProfitabilityItem = ProfitabilityResult & {
  /** Client report 24 Dec 2026 P2-26. */
  deliveredNotInvoiced: number;
  projectId: string;
  number: string;
  name: string;
  amendmentsExclTax: number;
  byUser: Array<{ userId: string; userName: string | null; hours: number; hoursWithoutRate: number; labourCost: number }>;
};

/** M03/F1: GET /api/projects/[id]/profitability (projectFinancials only; pass enabled=false otherwise). */
export function useProjectProfitability(projectId: string | null, enabled = true) {
  const { data, error, isLoading, mutate } = useSWR<{ success: boolean; item: ProjectProfitabilityItem }>(
    projectId && enabled ? `/api/projects/${projectId}/profitability` : null,
    fetchJson,
    { revalidateOnFocus: false }
  );
  return { profitability: data?.item ?? null, isLoading, error: error as ApiError | undefined, mutate };
}

/** M03/F1: GET /api/profitability?groupBy&from&to. */
export function useProfitability(params: { groupBy: ProfitabilityGroupBy; from?: string; to?: string }, enabled = true) {
  const { data, error, isLoading, mutate } = useSWR<{ success: boolean; groupBy: ProfitabilityGroupBy; items: ProfitabilityRowItem[]; totals: ProfitabilityResult & { projectCount: number } }>(
    enabled ? buildKey('/api/profitability', params) : null,
    fetchJson,
    { revalidateOnFocus: false, keepPreviousData: true }
  );
  return { rows: data?.items ?? [], totals: data?.totals ?? null, isLoading, error: error as ApiError | undefined, mutate };
}
