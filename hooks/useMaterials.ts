'use client';

import useSWR, { useSWRConfig } from 'swr';

import { buildKey, type QueryValue } from '@/hooks/business-query';
import { fetchJson, type ApiError } from '@/hooks/useCustomFields';
import type { StockMovementType } from '@/lib/materials/constants';

export type Pagination = { page: number; limit: number; total: number; totalPages: number };

/**
 * A material as GET /api/materials returns it (db/repository/material.ts MaterialView). `purchasePriceExclTax` is
 * absent when the caller may not see material costs (M06-D5): never render it then.
 */
export type MaterialItem = {
  _id: string;
  sku: string | null;
  name: string;
  description: string | null;
  unit: string;
  category: string | null;
  catalogueItemId: string | null;
  defaultSupplierId: string | null;
  supplier: { _id: string; name: string } | null;
  purchasePriceExclTax?: number | null;
  vatRate: number;
  reorderLevel: number;
  packaging?: { label: string; contentQty: number } | null;
  wastagePercent?: number;
  location?: string | null;
  /** Client spec 21 Dec 2026 §5.3: every supplier offer on this article (newest first); prices absent without the cost right. */
  priceHistory?: Array<{ supplierId: string; supplierName: string; unitPriceExclTax?: number; deliveryDate: string | null; leadDays: number | null; accepted: boolean; priceRequestId: string | null; at: string | null }>;
  stockOnHand: number;
  stockReserved: number;
  available: number;
  lowStock: boolean;
  isActive: boolean;
  createdAt: string | null;
  updatedAt: string | null;
};

/** One stock-ledger entry (MovementView); `unitCostExclTax` absent without the cost right. */
export type MovementItem = {
  _id: string;
  materialId: string;
  type: StockMovementType;
  quantity: number;
  fromReservedQty: number;
  projectId: string | null;
  requirementId: string | null;
  purchaseOrderId: string | null;
  purchaseOrderLineId: string | null;
  mediaId: string | null;
  unitCostExclTax?: number | null;
  note: string | null;
  performedBy: { _id: string; name: string } | null;
  occurredAt: string;
};

type ListResponse<T> = { success: boolean; items: T[]; pagination: Pagination };
export type MaterialFilterOptions = { categories: string[]; suppliers: Array<{ _id: string; name: string }> };

/** M06/F1: GET /api/materials (search, category, supplierId, isActive, lowStock, page, limit). */
export function useMaterials(params: Record<string, QueryValue>, enabled = true) {
  const key = enabled ? buildKey('/api/materials', params) : null;
  const { data, error, isLoading, mutate } = useSWR<ListResponse<MaterialItem> & { filters?: MaterialFilterOptions }>(key, fetchJson, { revalidateOnFocus: false, keepPreviousData: true });
  return { materials: data?.items ?? [], pagination: data?.pagination ?? null, filters: data?.filters ?? null, isLoading, error: error as ApiError | undefined, mutate };
}

/** M06/F1: GET /api/materials/[id]/movements (newest first, paginated). */
export function useMaterialMovements(materialId: string | null, page: number) {
  const key = materialId ? buildKey(`/api/materials/${materialId}/movements`, { page, limit: 20 }) : null;
  const { data, error, isLoading, mutate } = useSWR<ListResponse<MovementItem>>(key, fetchJson, { revalidateOnFocus: false, keepPreviousData: true });
  return { movements: data?.items ?? [], pagination: data?.pagination ?? null, isLoading, error: error as ApiError | undefined, mutate };
}

/** Revalidates every materials list and ledger (after a create / edit / adjustment). */
export function useRefreshMaterials() {
  const { mutate } = useSWRConfig();
  return () => mutate((key) => typeof key === 'string' && key.startsWith('/api/materials'));
}
