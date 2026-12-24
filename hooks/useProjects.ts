'use client';

import useSWR from 'swr';

import type { VehicleSnapshot } from '@/lib/vehicles/format';

import { buildKey, type QueryValue } from '@/hooks/business-query';
import { fetchJson, type ApiError } from '@/hooks/useCustomFields';
import { isReadOnlyProjectStatus } from '@/lib/projects/status';

export type ProjectStatus = 'draft' | 'planned' | 'in_progress' | 'on_hold' | 'completed' | 'cancelled';
export type PersonRef = { _id: string; name: string };

/** A project as returned by GET /api/projects (money keys absent without projectFinancials). */
export type RepairOrderItem = {
  priority?: string | null;
  diagnosis?: string | null;
  arrivalAt?: string | null;
  expectedCompletionAt?: string | null;
  pickupAt?: string | null;
  resourceId?: string | null;
};

export type ProjectListItem = {
  _id: string;
  number: string;
  name: string;
  status: ProjectStatus;
  clientId: string;
  client?: { _id: string; name: string } | null;
  /** Test report v3 I22: invoices' addressee and the architecte (ids and names; null = none). */
  billToClientId?: string | null;
  billTo?: { _id: string; name: string } | null;
  architectClientId?: string | null;
  architect?: { _id: string; name: string } | null;
  /** The general contractor who sent the tender (client report 24 Dec 2026 P2-03). */
  generalContractor?: { clientId?: string | null; name?: string | null; contactName?: string | null; email?: string | null; phone?: string | null } | null;
  supervisorId?: string | null;
  supervisor?: PersonRef | null;
  teamUserIds: string[];
  team?: PersonRef[];
  startDate?: string | null;
  endDate?: string | null;
  budget?: { amountExclTax?: number | null; estimatedCostExclTax?: number | null; hours?: number | null; /** The contract amount (P1-06): initial + accepted amendments, the same everywhere. */ initialExclTax?: number | null; amendmentsExclTax?: number | null; contractExclTax?: number | null } | null;
  siteAddress?: Record<string, string | null> | null;
  tags?: string[];
  workflowStep?: string | null;
  /** 0–100, only for a project with work items. */
  progressPercent?: number;
  customFields?: Record<string, unknown>;
  /** Garage sector: the vehicle of the repair order and its details at that time. */
  vehicleId?: string | null;
  vehicleSnapshot?: VehicleSnapshot | null;
  /** Garage sector: priority, diagnosis, arrival / expected completion / pickup and the workshop resource. */
  repairOrder?: RepairOrderItem | null;
  createdBy: string;
  updatedAt?: string;
  [key: string]: unknown;
};

type ListResponse = { success: boolean; items: ProjectListItem[]; pagination: { page: number; limit: number; total: number; totalPages: number } };

/** M03/F1: GET /api/projects with filters (status csv, clientId, supervisorId, memberId, search, dateFrom/dateTo, sortBy, page, limit, cf.*). */
export function projectsKey(params: Record<string, QueryValue> = {}) {
  return buildKey('/api/projects', params);
}

/** Client report 24 Dec 2026 I4: the projects something new can be put on (a cancelled or closed one is read-only). */
export function openProjects<T extends { _id: string; status?: string | null }>(projects: readonly T[], keepId?: string | null): T[] {
  return projects.filter((project) => project._id === keepId || !isReadOnlyProjectStatus(project.status));
}

export function useProjects(params: Record<string, QueryValue> = {}, enabled = true) {
  const key = enabled ? projectsKey(params) : null;
  const { data, error, isLoading, mutate } = useSWR<ListResponse>(key, fetchJson, { revalidateOnFocus: false, keepPreviousData: true });
  return { projects: data?.items ?? [], pagination: data?.pagination ?? null, isLoading, error: error as ApiError | undefined, mutate, key };
}
