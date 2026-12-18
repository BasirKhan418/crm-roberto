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
  estimatedDueDate?: string | null;
  intervalMonths: number | null;
  intervalKm: number | null;
  leadDays: number;
  notifyCustomer: boolean;
  status: string;
  companyNotifiedAt: string | null;
  customerNotifiedAt: string | null;
  customerSkippedAt?: string | null;
  completedAt: string | null;
  completedMileageKm: number | null;
  notes: string | null;
  plate?: string | null;
  vehicleLabel?: string | null;
  clientName?: string | null;
  mileageKm?: number | null;
};

export type VehicleItem = {
  _id: string;
  clientId: string;
  clientName: string | null;
  plate: string;
  make: string | null;
  model: string | null;
  vin: string | null;
  registrationCountry: string | null;
  version: string | null;
  manufactureYear: number | null;
  firstRegistration: string | null;
  fuel: string | null;
  engine: string | null;
  powerKw: number | null;
  transmission: string | null;
  colour: string | null;
  mileageKm: number | null;
  mileageAt: string | null;
  mileageHistory: Array<{ km: number; at: string; source: string; sourceId: string | null }>;
  driverName: string | null;
  driverPhone: string | null;
  billingClient: VehicleContactRef;
  leasingCompany: VehicleContactRef;
  insurer: VehicleContactRef;
  insurancePolicyNumber: string | null;
  notes: string | null;
  customFields: Record<string, unknown>;
  archivedAt: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  nextReminder: VehicleReminderItem | null;
  nextInspection: VehicleReminderItem | null;
  nextService: VehicleReminderItem | null;
};

export type VehicleContactRef = { _id: string; name: string } | null;

/** An active vehicle with the same plate or VIN (GET /api/vehicles/lookup, or the 409 of a save). */
export type ExistingVehicleItem = { _id: string; plate: string; vin: string | null; clientId: string; clientName: string | null; match: 'plate' | 'vin' };

export type VehicleHistoryItem = {
  projects: Array<{ _id: string; number: string; name: string; status: string; workflowStep: string | null; startDate: string | null; createdAt: string | null; mileageKm: number | null }>;
  quotes: Array<{ _id: string; quoteNumber: string; subject: string | null; status: string; date: string | null; totalIncludingTax: number; mileageKm: number | null }>;
  invoices: Array<{ _id: string; invoiceNumber: string; subject: string | null; status: string; date: string | null; totalIncludingTax: number; mileageKm: number | null }>;
  receptions?: Array<{ _id: string; projectId: string; projectNumber: string; status: string; date: string | null; mileageKm: number | null }>;
  deliveries?: Array<{ _id: string; projectId: string; projectNumber: string; status: string; version: number; date: string | null; mileageKm: number | null }>;
};


/** GET /api/vehicles (clientId / q filters). `enabled` false: no request. */
export function useVehicles(params: { clientId?: string | null; contactId?: string | null; q?: string; archived?: boolean; enabled?: boolean }) {
  const enabled = params.enabled !== false && (params.clientId === undefined || Boolean(params.clientId)) && (params.contactId === undefined || Boolean(params.contactId));
  const key = enabled
    ? buildKey('/api/vehicles', { clientId: params.clientId ?? undefined, contactId: params.contactId ?? undefined, q: params.q?.trim() || undefined, archived: params.archived ? 'true' : undefined })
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
export function useDueVehicleReminders(days: number | 'all' = 30, enabled = true, filters: { kind?: string | null; overdue?: boolean; q?: string; customer?: boolean } = {}) {
  const key = enabled
    ? buildKey('/api/vehicles/reminders', { days: String(days), kind: filters.kind || undefined, overdue: filters.overdue ? 'true' : undefined, q: filters.q?.trim() || undefined, customer: filters.customer ? 'true' : undefined })
    : null;
  const query = useSWR<{ success: boolean; items: VehicleReminderItem[] }>(key, fetchJson, { revalidateOnFocus: false, keepPreviousData: true });
  return { reminders: query.data?.items ?? null, isLoading: query.isLoading, error: query.error as ApiError | undefined, mutate: query.mutate };
}

export type MaintenancePresetItem = { kind: string; intervalMonths: number | null; intervalKm: number | null; leadDays: number | null; notifyCustomer: boolean };

/** GET /api/vehicles/maintenance-presets: the intervals the garage confirmed, per reminder type. */
export function useMaintenancePresets(enabled = true) {
  const query = useSWR<{ success: boolean; presets: MaintenancePresetItem[] }>(enabled ? '/api/vehicles/maintenance-presets' : null, fetchJson, { revalidateOnFocus: false });
  return { presets: query.data?.presets ?? null, isLoading: query.isLoading, mutate: query.mutate };
}
