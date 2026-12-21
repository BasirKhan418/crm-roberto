'use client';

import useSWR from 'swr';

import { fetchJson, type ApiError } from '@/hooks/useCustomFields';
import type { FleetDeadline, FleetStatus } from '@/lib/fleet/constants';

/** Fleet & equipment (client request 18 Dec 2026). Not the garage customers' fleet (hooks/useFleet.ts). */
export type FleetUse = { source: string; label: string; start: string; end: string };
export type FleetItem = {
  _id: string;
  name: string;
  kind: string;
  notes: string | null;
  order: number;
  archivedAt: string | null;
  reference: string | null;
  departmentKey: string | null;
  status: FleetStatus;
  location: string | null;
  brand: string | null;
  model: string | null;
  assignedUserIds: string[];
  deadlines: FleetDeadline[];
  inUse: FleetUse | null;
  photoUrl: string | null;
  assignedNames: Record<string, string>;
  /** Client spec 21 Dec 2026 §3.6. */
  assignment: FleetCurrentAssignment | null;
};
export type FleetCurrentAssignment = { target: 'user' | 'project'; user: { _id: string; name: string; phone: string | null } | null; project: { _id: string; label: string } | null; since: string };
export type FleetDocument = { _id: string; name: string; fileName: string; mimeType: string; size: number; downloadUrl: string; isImage: boolean; addedAt: string };

export const fleetListKey = (archived: boolean) => (archived ? '/api/fleet?archived=true' : '/api/fleet');

export function useCompanyFleet(archived = false, enabled = true) {
  const { data, error, isLoading, mutate } = useSWR<{ success: boolean; items: FleetItem[] }>(enabled ? fleetListKey(archived) : null, fetchJson, { revalidateOnFocus: true, keepPreviousData: true });
  return { items: data?.items ?? null, error: error as ApiError | undefined, isLoading, mutate };
}

export function useFleetItem(id: string | null) {
  const { data, error, isLoading, mutate } = useSWR<{ success: boolean; item: FleetItem; upcoming: FleetUse[]; documents: FleetDocument[] }>(id ? `/api/fleet/${id}` : null, fetchJson, {
    revalidateOnFocus: true,
  });
  return { data: data ?? null, error: error as ApiError | undefined, isLoading, mutate };
}
