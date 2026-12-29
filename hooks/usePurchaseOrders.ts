'use client';

import useSWR, { useSWRConfig } from 'swr';

import { buildKey, type QueryValue } from '@/hooks/business-query';
import type { OverOrder } from '@/lib/materials/over-order';
import { fetchJson, type ApiError } from '@/hooks/useCustomFields';
import type { Pagination } from '@/hooks/useMaterials';
import type { PurchaseOrderRiskFlag, PurchaseOrderStatus } from '@/lib/materials/constants';

type Person = { _id: string; name: string } | null;

/**
 * A purchase order as the API returns it (db/repository/purchase-order.ts PurchaseOrderView). Every money key
 * (totals, line prices and amounts) is absent without the material-cost right (M06-D5): never render it then.
 */
export type PurchaseOrderLine = {
  _id: string;
  materialId: string;
  requirementId: string | null;
  description: string;
  unit: string;
  quantity: number;
  receivedQty: number;
  unitPriceExclTax?: number;
  vatRate: number;
  totalExclTax?: number;
  vatAmount?: number;
  totalInclTax?: number;
};

export type PurchaseOrderReceipt = {
  _id: string;
  receivedAt: string;
  receivedBy: Person;
  note: string | null;
  deliveryNoteMediaId: string | null;
  lines: Array<{ lineId: string; quantity: number }>;
  /** Client spec 21 Dec 2026 §5.5 (mobile goods receipt): condition, remark, delivery-note photo, signature. */
  condition?: 'complete' | 'missing' | 'damaged' | null;
  remark?: string | null;
  photoUrl?: string | null;
  signatureUrl?: string | null;
  signedByName?: string | null;
};

export type PurchaseOrderItem = {
  _id: string;
  number: string;
  supplierId: string;
  supplier: { _id: string; name: string; email: string | null } | null;
  projectId: string | null;
  project: { _id: string; number: string; name: string } | null;
  status: PurchaseOrderStatus;
  lines: PurchaseOrderLine[];
  totalExclTax?: number;
  totalVat?: number;
  totalInclTax?: number;
  expectedDeliveryDate: string | null;
  deliveryAddress: string | null;
  /** Client spec 21 Dec 2026 §5.4: « Livrer à » the depot or the site (+ the site lead printed on the order). */
  deliveryTarget?: 'depot' | 'project' | null;
  deliveryContact?: { name: string | null; phone: string | null } | null;
  overOrders?: OverOrder[];
  priceRequestId?: string | null;
  notes: string | null;
  requestedBy: Person;
  submittedBy: Person;
  submittedAt: string | null;
  approvedBy: Person;
  approvedAt: string | null;
  rejectedReason: string | null;
  sentAt: string | null;
  sentTo: string[];
  hasPdf: boolean;
  pdfUrl: string | null;
  receipts: PurchaseOrderReceipt[];
  riskFlags: PurchaseOrderRiskFlag[];
  cancelledAt: string | null;
  cancelReason: string | null;
  createdAt: string | null;
  updatedAt: string | null;
};

type ListResponse = { success: boolean; items: PurchaseOrderItem[]; pagination: Pagination };
type ItemResponse = { success: boolean; item: PurchaseOrderItem };

/** M06/F2: GET /api/purchase-orders (status, supplierId, projectId, page, limit; newest first). */
export function usePurchaseOrders(params: Record<string, QueryValue>, enabled = true) {
  const key = enabled ? buildKey('/api/purchase-orders', params) : null;
  const { data, error, isLoading, mutate } = useSWR<ListResponse>(key, fetchJson, { revalidateOnFocus: false, keepPreviousData: true });
  return { orders: data?.items ?? [], pagination: data?.pagination ?? null, isLoading, error: error as ApiError | undefined, mutate };
}

export function purchaseOrderKey(id: string): string {
  return `/api/purchase-orders/${id}`;
}

/** M06/F2: GET /api/purchase-orders/[id]. */
export function usePurchaseOrder(id: string | null, enabled = true) {
  const key = id && enabled ? purchaseOrderKey(id) : null;
  const { data, error, isLoading, mutate } = useSWR<ItemResponse>(key, fetchJson, { revalidateOnFocus: false });
  return { order: data?.item ?? null, isLoading, error: error as ApiError | undefined, mutate };
}

export type DeliveryPreview = { address: string | null; contact: { name: string | null; phone: string | null } | null };

/** Client report 27 Dec 2026 UX-20: GET /api/purchase-orders/delivery-preview — where a new order would be delivered. */
export function useDeliveryPreview(projectId: string) {
  const { data, error, isLoading } = useSWR<{ success: boolean; item: { depot: DeliveryPreview; project: DeliveryPreview | null } }>(buildKey('/api/purchase-orders/delivery-preview', { projectId }), fetchJson, { revalidateOnFocus: false });
  return { preview: data?.item ?? null, isLoading, error: error as ApiError | undefined };
}

/** After a transition: every purchase-order list and detail, the materials (ordered / received stock) and overviews. */
export function useRefreshPurchaseOrders() {
  const { mutate } = useSWRConfig();
  return () =>
    mutate(
      (key) =>
        typeof key === 'string' &&
        (key.startsWith('/api/purchase-orders') || key.startsWith('/api/materials') || (key.startsWith('/api/projects/') && key.endsWith('/materials/overview')))
    );
}
