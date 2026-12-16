'use client';

import useSWR from 'swr';

import { sendBusinessRequest } from '@/hooks/business-query';
import { fetchJson, type ApiError } from '@/hooks/useCustomFields';

/** Garage sector, phase 4: client shapes of /api/clients/[id]/fleet (db/repository/fleet.ts). Money in cents excl. VAT. */
export type FleetAgreement = {
  reference: string | null;
  startsAt: string | null;
  endsAt: string | null;
  labourDiscountPercent: number | null;
  partsDiscountPercent: number | null;
  includedServices: string | null;
  notes: string | null;
  updatedAt: string | null;
};
export type FleetVehicle = {
  _id: string;
  plate: string;
  label: string | null;
  roles: Array<'owner' | 'billing' | 'leasing'>;
  driverName: string | null;
  driverPhone: string | null;
  mileageKm: number | null;
  openOrders: number;
  nextReminder: { kind: string; label: string | null; dueAt: string; overdue: boolean } | null;
  costExclTax: number | null;
  invoiceCount: number | null;
};
export type Fleet = {
  agreement: FleetAgreement | null;
  vehicles: FleetVehicle[];
  totals: { vehicles: number; openOrders: number; remindersOverdue: number; remindersSoon: number; costExclTax: number | null };
};

export function useFleet(clientId: string | null) {
  const query = useSWR<{ success: boolean; item: Fleet }>(clientId ? `/api/clients/${clientId}/fleet` : null, fetchJson, { revalidateOnFocus: true });
  return { fleet: query.data?.item ?? null, isLoading: query.isLoading, error: query.error as ApiError | undefined, mutate: query.mutate };
}

export const saveFleetAgreement = (clientId: string, agreement: Omit<FleetAgreement, 'updatedAt'> | null) =>
  sendBusinessRequest<{ agreement: FleetAgreement | null }>(`/api/clients/${clientId}/fleet`, 'PUT', { agreement });
