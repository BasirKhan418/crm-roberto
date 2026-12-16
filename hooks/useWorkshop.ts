'use client';

import useSWR from 'swr';

import { buildKey } from '@/hooks/business-query';
import { fetchJson } from '@/hooks/useCustomFields';
import type { ProjectStatus } from '@/hooks/useProjects';

/** Garage sector: client shapes of /api/workshop (db/repository/workshop.ts). */
export type WorkshopResourceItem = { _id: string; name: string; kind: string; notes: string | null; order: number; archivedAt: string | null };
export type BusyItem = { kind: 'repair_order' | 'appointment' | 'absence'; id: string; label: string; start: string; end: string };
export type WorkshopAvailabilityData = {
  resources: Array<{ resourceId: string; items: BusyItem[] }>;
  users: Array<{ userId: string; name: string; items: BusyItem[] }>;
};

/** GET /api/workshop/resources: bays, lifts and workstations (active ones; `includeArchived` for settings). */
export function useWorkshopResources(enabled = true, includeArchived = false) {
  const key = enabled ? buildKey('/api/workshop/resources', { archived: includeArchived ? 'true' : undefined }) : null;
  const query = useSWR<{ success: boolean; items: WorkshopResourceItem[] }>(key, fetchJson, { revalidateOnFocus: false });
  return { resources: query.data?.items ?? null, isLoading: query.isLoading, mutate: query.mutate };
}

/** GET /api/workshop/availability: what occupies resources and mechanics in [from, to] (null = no query). */
export function useWorkshopAvailability(range: { from: string; to: string; exceptProjectId?: string; exceptEventId?: string } | null) {
  const key = range ? buildKey('/api/workshop/availability', range) : null;
  const query = useSWR<{ success: boolean } & WorkshopAvailabilityData>(key, fetchJson, { revalidateOnFocus: false, keepPreviousData: true });
  return { availability: query.data ? { resources: query.data.resources, users: query.data.users } : null, isLoading: query.isLoading };
}

export type BoardOrder = {
  _id: string;
  number: string;
  name: string;
  status: ProjectStatus;
  step: string | null;
  priority: 'low' | 'normal' | 'high' | 'urgent';
  plate: string | null;
  vehicle: string | null;
  clientName: string | null;
  resourceId: string | null;
  start: string;
  end: string;
};
export type BoardAppointment = { _id: string; title: string; start: string; end: string; resourceId: string | null; interventionType: string | null; plate: string | null; projectId: string | null };
export type WorkshopBoardData = { resources: WorkshopResourceItem[]; orders: BoardOrder[]; appointments: BoardAppointment[] };

/** GET /api/workshop/board: resources × period with the repair orders and the garage appointments. */
export function useWorkshopBoard(range: { from: string; to: string } | null) {
  const key = range ? buildKey('/api/workshop/board', range) : null;
  const query = useSWR<{ success: boolean } & WorkshopBoardData>(key, fetchJson, { revalidateOnFocus: true, keepPreviousData: true });
  return { board: query.data ?? null, isLoading: query.isLoading, error: query.error as { status?: number } | undefined, mutate: query.mutate };
}
