'use client';

import useSWR, { useSWRConfig } from 'swr';

import { buildKey, type QueryValue } from '@/hooks/business-query';
import { fetchJson, type ApiError } from '@/hooks/useCustomFields';
import type { OverOrder } from '@/lib/materials/over-order';
import type { Pagination } from '@/hooks/useMaterials';

/** Client spec 21 Dec 2026 §5.3: a price request as db/repository/price-request.ts PriceRequestView returns it. */
export type PriceRequestOffer = {
  /** Absent without the material cost right. */
  unitPrices?: Array<number | null>;
  totalExclTax?: number | null;
  deliveryDate: string | null;
  validUntil: string | null;
  leadDays: number | null;
  note: string | null;
  source: 'ocr' | 'manual';
  enteredAt: string | null;
};

export type PriceRequestSupplier = {
  supplierId: string;
  name: string;
  email: string | null;
  status: 'sent' | 'answered' | 'accepted' | 'declined';
  sentAt: string | null;
  offer: PriceRequestOffer | null;
  offerFile: { name: string; url: string; size: number } | null;
  decidedAt: string | null;
  /** When the refusal e-mail left (null = none was sent). */
  declineEmailSentAt: string | null;
  purchaseOrder: { _id: string; number: string } | null;
  badges: { fastest: boolean; cheapest: boolean; tooLate: boolean; complete: boolean; total?: number | null };
};

export type PriceRequestItem = {
  _id: string;
  number: string;
  status: 'sent' | 'accepted' | 'closed' | 'cancelled';
  project: { _id: string; number: string; name: string } | null;
  neededBy: string | null;
  subject: string | null;
  message: string | null;
  items: Array<{ _id: string; materialId: string | null; supplierItemId: string | null; fromCatalogue: boolean; description: string; quantity: number; unit: string }>;
  suppliers: PriceRequestSupplier[];
  answered: number;
  createdBy: { _id: string; name: string } | null;
  createdAt: string | null;
};

/** P2-22: where the order of an accepted offer would be delivered, and what to check before it leaves. */
export type AcceptPreview = {
  depot: { address: string | null; contact: { name: string | null; phone: string | null } | null };
  project: { address: string | null; contact: { name: string | null; phone: string | null } | null } | null;
  overOrders: OverOrder[];
};

export type OfferProposal = {
  unitPrices: Array<number | null>;
  totalExclTax: number | null;
  deliveryDate: string | null;
  leadDays: number | null;
  validUntil: string | null;
  method: string[];
  excerpt: string;
};

export function usePriceRequests(params: Record<string, QueryValue>, enabled = true) {
  const key = enabled ? buildKey('/api/price-requests', params) : null;
  const { data, error, isLoading, mutate } = useSWR<{ items: PriceRequestItem[]; pagination: Pagination }>(key, fetchJson, { revalidateOnFocus: false, keepPreviousData: true });
  return { requests: data?.items ?? [], pagination: data?.pagination ?? null, isLoading, error: error as ApiError | undefined, mutate };
}

export function usePriceRequest(id: string | null) {
  const { data, error, isLoading, mutate } = useSWR<{ item: PriceRequestItem; withPrices: boolean; delivery?: AcceptPreview | null }>(id ? `/api/price-requests/${id}` : null, fetchJson, { revalidateOnFocus: false });
  return { request: data?.item ?? null, withPrices: data?.withPrices ?? false, delivery: data?.delivery ?? null, isLoading, error: error as ApiError | undefined, mutate };
}

export function useRefreshPriceRequests() {
  const { mutate } = useSWRConfig();
  return () => mutate((key) => typeof key === 'string' && (key.startsWith('/api/price-requests') || key.startsWith('/api/materials')));
}
