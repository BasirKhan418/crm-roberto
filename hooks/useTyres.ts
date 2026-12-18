'use client';

import useSWR from 'swr';

import { buildKey, sendBusinessRequest } from '@/hooks/business-query';
import { fetchJson, type ApiError } from '@/hooks/useCustomFields';
import type { TyreAction, TyreCondition, TyreHistoryKind, TyreSeason, TyreSetStatus } from '@/lib/garage/tyres';

/** Garage sector, phase 4: client shapes of /api/tyres (db/repository/tyre.ts). */
type Ref = { _id: string; name: string } | null;

export type TyreSetItem = {
  _id: string;
  number: string;
  client: Ref;
  vehicle: { _id: string; plate: string; label: string | null; mileageKm?: number | null } | null;
  season: TyreSeason;
  brand: string | null;
  model: string | null;
  size: string | null;
  loadSpeedIndex: string | null;
  quantity: number;
  withRims: boolean;
  condition: TyreCondition;
  treadDepthsMm: number[];
  treadMeasuredAt: string | null;
  dot: string | null;
  status: TyreSetStatus;
  location: string | null;
  storedAt: string | null;
  storageFeeCents: number | null;
  /** Garage report 18 Dec 2026 (FG3): the invoice of the current storage period. */
  storageInvoice?: { _id: string; invoiceNumber: string; status: string } | null;
  notes: string | null;
  history: Array<{ _id: string; kind: TyreHistoryKind; at: string; by: Ref; from: string | null; to: string | null; location: string | null; mileageKm: number | null; project: { _id: string; number: string } | null; note: string | null; treadDepthsMm?: number[] }>;
  updatedAt: string | null;
};

export type TyreSetInput = {
  clientId?: string;
  vehicleId?: string | null;
  season?: TyreSeason;
  brand?: string | null;
  model?: string | null;
  size?: string | null;
  loadSpeedIndex?: string | null;
  quantity?: number;
  withRims?: boolean;
  condition?: TyreCondition;
  treadDepthsMm?: number[];
  dot?: string | null;
  status?: 'stored' | 'mounted';
  location?: string | null;
  storageFeeCents?: number | null;
  notes?: string | null;
};

export type TyreActionInput = {
  action: TyreAction;
  location?: string | null;
  mileageKm?: number | null;
  treadDepthsMm?: number[];
  condition?: TyreCondition;
  note?: string | null;
  reminderDate?: string | null;
  notifyCustomer?: boolean;
};

type Write = { item: TyreSetItem; sharedLocation: string[]; reminderId?: string | null };

export function useTyreSets(params: { q?: string; status?: string; season?: string; vehicleId?: string; clientId?: string; page?: number; limit?: number }, enabled = true) {
  const key = enabled ? buildKey('/api/tyres', { ...params, q: params.q?.trim() || undefined, page: params.page ? String(params.page) : undefined, limit: params.limit ? String(params.limit) : undefined }) : null;
  const query = useSWR<{ success: boolean; items: TyreSetItem[]; pagination: { page: number; limit: number; total: number; totalPages: number } }>(key, fetchJson, { revalidateOnFocus: true, keepPreviousData: true });
  return { sets: query.data?.items ?? null, pagination: query.data?.pagination ?? null, isLoading: query.isLoading, error: query.error as ApiError | undefined, mutate: query.mutate };
}

export function useTyreSet(id: string | null) {
  const query = useSWR<{ success: boolean; item: TyreSetItem }>(id ? `/api/tyres/${id}` : null, fetchJson, { revalidateOnFocus: true });
  return { set: query.data?.item ?? null, isLoading: query.isLoading, error: query.error as ApiError | undefined, mutate: query.mutate };
}

export const createTyreSet = (body: TyreSetInput) => sendBusinessRequest<Write>('/api/tyres', 'POST', body);
export const updateTyreSet = (id: string, body: TyreSetInput) => sendBusinessRequest<Write>(`/api/tyres/${id}`, 'PATCH', body);
export const deleteTyreSet = (id: string) => sendBusinessRequest(`/api/tyres/${id}`, 'DELETE');
export const tyreAction = (id: string, body: TyreActionInput) => sendBusinessRequest<Write>(`/api/tyres/${id}/actions`, 'POST', body);
/** FG3: draft invoice of the current storage period (409 when already invoiced). */
export const invoiceTyreStorage = (id: string) =>
  sendBusinessRequest<{ data: { invoiceId: string; invoiceNumber: string; status: string } }>(`/api/tyres/${id}/storage-invoice`, 'POST', {});
export const swapTyres = (body: { vehicleId: string; mountId: string; location: string; mileageKm?: number | null; reminderDate?: string | null; notifyCustomer?: boolean }) =>
  sendBusinessRequest<{ mounted: TyreSetItem; stored: TyreSetItem | null; reminderId: string | null; sharedLocation: string[] }>('/api/tyres/swap', 'POST', body);
