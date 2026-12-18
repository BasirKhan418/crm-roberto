'use client';

import useSWR from 'swr';

import { fetchJson, type ApiError } from '@/hooks/useCustomFields';
import type { AgendaSettings, PlanningDepartment, PlanningGrouping, PlanningSettings } from '@/lib/planning/resources';
import type { PlanningProfileConfig } from '@/lib/planning/sector-config';

export type TeamItem = {
  _id: string;
  name: string;
  color: string | null;
  leaderUserId: string | null;
  memberUserIds: string[];
  departmentKey: string | null;
  notes: string | null;
  order: number;
  archivedAt: string | null;
};

export type PlanningSettingsResponse = {
  success: boolean;
  industryKey: string | null;
  config: PlanningProfileConfig;
  groupings: PlanningGrouping[];
  planning: PlanningSettings & { departments: PlanningDepartment[]; departmentsSuggested: boolean };
  agenda: AgendaSettings;
  inventory: { teams: number; resources: number };
};

export const PLANNING_SETTINGS_KEY = '/api/settings/planning';
export const teamsKey = (archived = false) => (archived ? '/api/teams?archived=true' : '/api/teams');

/** Universal Planning spec (18 Dec 2026): the company's planning profile, working time, departments, agenda settings. */
export function usePlanningSettings(enabled = true) {
  const { data, error, isLoading, mutate } = useSWR<PlanningSettingsResponse>(enabled ? PLANNING_SETTINGS_KEY : null, fetchJson, { revalidateOnFocus: false });
  return { settings: data ?? null, isLoading, error: error as ApiError | undefined, mutate };
}

/** The company's teams (active, or with `archived` the archived ones too). */
export function useTeams(enabled = true, archived = false) {
  const { data, error, isLoading, mutate } = useSWR<{ success: boolean; items: TeamItem[] }>(enabled ? teamsKey(archived) : null, fetchJson, { revalidateOnFocus: false });
  return { teams: data?.items ?? null, isLoading, error: error as ApiError | undefined, mutate };
}
