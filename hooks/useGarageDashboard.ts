'use client';

import useSWR from 'swr';

import { fetchJson, type ApiError } from '@/hooks/useCustomFields';

/** Client shape of GET /api/dashboard/garage (db/repository/garage-dashboard.ts). Parts are null without access. */
export type GarageDashboardData = {
  orders: {
    expectedToday: number;
    inWorkshop: number;
    waitingApproval: number;
    waitingInsurance: number;
    waitingParts: number;
    ready: number;
    late: number;
    byStep: Array<{ step: string; count: number }>;
  } | null;
  additionalWorkPending: number | null;
  claims: { pending: number; waitingApproval: number } | null;
  appointmentsToday: number | null;
  quotesPending: number | null;
  invoices: { unpaid: number; overdue: number } | null;
  reminders: { overdue: number; soon: number } | null;
};

/** Garage sector (§17): workshop indicators, refreshed every minute and on focus. */
export function useGarageDashboard(enabled = true) {
  const { data, error, isLoading } = useSWR<{ success: boolean; dashboard: GarageDashboardData }>(enabled ? '/api/dashboard/garage' : null, fetchJson, {
    refreshInterval: 60_000,
    revalidateOnFocus: true,
    keepPreviousData: true,
    shouldRetryOnError: false,
  });
  return { dashboard: data?.dashboard ?? null, error: error as ApiError | undefined, isLoading };
}
