'use client';

import useSWR from 'swr';

import { buildKey } from '@/hooks/business-query';
import { fetchJson, type ApiError } from '@/hooks/useCustomFields';

/** Garage sector: client shapes of the /api/vehicles payloads (db/repository/vehicle.ts VehicleRow / ReminderRow). */
export type VehicleReminderItem = {
  _id: string;
  vehicleId: string;
  clientId: string;
  kind: string;
  label: string | null;
  dueDate: string;
  dueMileageKm: number | null;
  intervalMonths: number | null;
  intervalKm: number | null;
  leadDays: number;
  notifyCustomer: boolean;
  status: string;
  companyNotifiedAt: string | null;
  customerNotifiedAt: string | null;
  completedAt: string | null;
  completedMileageKm: number | null;
  notes: string | null;
  plate?: string | null;
  vehicleLabel?: string | null;
  clientName?: string | null;
};

export type VehicleItem = {
  _id: string;
  clientId: string;
  clientName: string | null;
  plate: string;
  make: string | null;
  model: string | null;
  vin: string | null;
  firstRegistration: string | null;
  fuel: string | null;
  mileageKm: number | null;
  mileageAt: string | null;
  mileageHistory: Array<{ km: number; at: string; source: string; sourceId: string | null }>;
  notes: string | null;
  archivedAt: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  nextReminder: VehicleReminderItem | null;
};

export type VehicleHistoryItem = {
  projects: Array<{ _id: string; number: string; name: string; status: string; workflowStep: string | null; startDate: string | null; createdAt: string | null; mileageKm: number | null }>;
  quotes: Array<{ _id: string; quoteNumber: string; subject: string | null; status: string; date: string | null; totalIncludingTax: number; mileageKm: number | null }>;
  invoices: Array<{ _id: string; invoiceNumber: string; subject: string | null; status: string; date: string | null; totalIncludingTax: number; mileageKm: number | null }>;
};


/** GET /api/vehicles (clientId / q filters). `enabled` false: no request. */
export function useVehicles(params: { clientId?: string | null; q?: string; archived?: boolean; enabled?: boolean }) {
  const enabled = params.enabled !== false && (params.clientId === undefined || Boolean(params.clientId));
  const key = enabled
    ? buildKey('/api/vehicles', { clientId: params.clientId ?? undefined, q: params.q?.trim() || undefined, archived: params.archived ? 'true' : undefined })
    : null;
  const query = useSWR<{ success: boolean; items: VehicleItem[] }>(key, fetchJson, { revalidateOnFocus: false, keepPreviousData: true });
  return {
    vehicles: query.data?.items ?? null,
    isLoading: query.isLoading,
    error: query.error as ApiError | undefined,
    mutate: async () => {
      await query.mutate();
    },
  };
}

/** GET /api/vehicles/[id]: the vehicle, its reminders and its history. */
export function useVehicle(id: string | null) {
  const query = useSWR<{ success: boolean; item: VehicleItem; reminders: VehicleReminderItem[]; history: VehicleHistoryItem }>(id ? `/api/vehicles/${id}` : null, fetchJson, {
    revalidateOnFocus: false,
  });
  return {
    vehicle: query.data?.item ?? null,
    reminders: query.data?.reminders ?? [],
    history: query.data?.history ?? null,
    isLoading: query.isLoading,
    error: query.error as ApiError | undefined,
    mutate: async () => {
      await query.mutate();
    },
  };
}

/** GET /api/vehicles/reminders?days=N: open reminders due within N days (overdue included). */
export function useDueVehicleReminders(days = 30, enabled = true) {
  const query = useSWR<{ success: boolean; items: VehicleReminderItem[] }>(enabled ? `/api/vehicles/reminders?days=${days}` : null, fetchJson, { revalidateOnFocus: false });
  return { reminders: query.data?.items ?? null, isLoading: query.isLoading, mutate: query.mutate };
}
