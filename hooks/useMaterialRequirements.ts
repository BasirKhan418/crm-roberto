'use client';

import useSWR, { useSWRConfig } from 'swr';

import { fetchJson, type ApiError } from '@/hooks/useCustomFields';
import type { MaterialRequirementStatus, PurchaseOrderRiskFlag } from '@/lib/materials/constants';

/** One requirement of GET /api/projects/[id]/materials/overview (RequirementView + free stock + PO risk flags). */
export type RequirementItem = {
  _id: string;
  projectId: string;
  materialId: string;
  material: { _id: string; name: string; unit: string; sku: string | null } | null;
  workItemId: string | null;
  workItem: { _id: string; number: string | null; description: string } | null;
  requiredQty: number;
  reservedQty: number;
  orderedQty: number;
  receivedQty: number;
  consumedQty: number;
  shortage: number;
  status: MaterialRequirementStatus;
  neededBy: string | null;
  notes: string | null;
  available: number;
  riskFlags: PurchaseOrderRiskFlag[];
  createdAt: string | null;
  updatedAt: string | null;
};

/** Money totals: absent without the material-cost right (M06-D5). */
export type MaterialsOverviewTotals = { requiredExclTax: number; reservedExclTax: number; shortageExclTax: number; consumedExclTax: number };

type OverviewResponse = { success: boolean; item: { projectId: string; items: RequirementItem[]; totals?: MaterialsOverviewTotals } };

export function materialsOverviewKey(projectId: string): string {
  return `/api/projects/${projectId}/materials/overview`;
}

/**
 * M06/F1: the project Materials tab reads the overview (every requirement with its quantities, shortage, status,
 * neededBy, free stock and delivery risks) instead of the paginated requirement list.
 */
export function useMaterialRequirements(projectId: string | null, enabled = true) {
  const key = projectId && enabled ? materialsOverviewKey(projectId) : null;
  const { data, error, isLoading, mutate } = useSWR<OverviewResponse>(key, fetchJson, { revalidateOnFocus: false, keepPreviousData: true });
  return { requirements: data?.item.items ?? [], totals: data?.item.totals, isLoading, error: error as ApiError | undefined, mutate };
}

/** After a stock action: the overview, the materials lists (stock changed) and the project's purchase orders. */
export function useRefreshMaterialRequirements(projectId: string) {
  const { mutate } = useSWRConfig();
  return () =>
    // The three blocks of the tab, the stock, the orders and the costs of the project show the same quantities.
    mutate((key) => typeof key === 'string' && (key === materialsOverviewKey(projectId) || key === `/api/projects/${projectId}/material-check` || key === `/api/projects/${projectId}/loading-slips` || key.startsWith(`/api/projects/${projectId}/profitability`) || key.startsWith('/api/materials') || key.startsWith('/api/purchase-orders')));
}
