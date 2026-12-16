'use client';

import useSWR from 'swr';

import { fetchJson } from '@/hooks/useCustomFields';

/** Garage sector: client shape of GET /api/projects/[id]/reception (db/repository/vehicle-reception.ts). */
export type ReceptionDamage = { _id?: string; zone: string; kind: string; description: string | null; mediaIds: string[] };
export type VehicleReceptionItem = {
  _id: string;
  projectId: string;
  clientId: string;
  vehicleId: string | null;
  status: 'draft' | 'signed';
  arrivalAt: string | null;
  mileageKm: number | null;
  fuelEighths: number | null;
  batteryPercent: number | null;
  warningLights: string[];
  reportedIssues: string | null;
  requestedServices: string | null;
  damages: ReceptionDamage[];
  accessories: string[];
  belongings: string | null;
  keysCount: number | null;
  keysLocation: string | null;
  expectedPickupAt: string | null;
  notes: string | null;
  signature: { signerName: string | null; signerEmail: string | null; signedAt: string | null } | null;
  hasPdf: boolean;
  documentId: string | null;
  updatedAt: string | null;
};

export function useVehicleReception(projectId: string | null) {
  const query = useSWR<{ success: boolean; item: VehicleReceptionItem | null }>(projectId ? `/api/projects/${projectId}/reception` : null, fetchJson, { revalidateOnFocus: false });
  return { reception: query.data ? query.data.item : undefined, isLoading: query.isLoading, mutate: query.mutate };
}
