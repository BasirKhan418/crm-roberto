'use client';

import useSWR from 'swr';

import { fetchJson, type ApiError } from '@/hooks/useCustomFields';
import type { EmployeeFile, EmployeeListItem, HrDashboard, OwnTime, StaffTime } from '@/lib/hr/types';

/** Human resources (client request 29 Dec 2026). Personal data: nothing is kept in the browser beyond the page's cache. */
export const employeesKey = (left = false) => (left ? '/api/hr/employees?left=true' : '/api/hr/employees');

export function useHrDashboard(enabled = true) {
  const { data, error, mutate } = useSWR<{ item: HrDashboard }>(enabled ? '/api/hr/dashboard' : null, fetchJson, { revalidateOnFocus: true });
  return { dashboard: data?.item ?? null, error: error as ApiError | undefined, mutate };
}

export function useEmployees(left: boolean, enabled = true) {
  const { data, error, mutate } = useSWR<{ items: EmployeeListItem[] }>(enabled ? employeesKey(left) : null, fetchJson, { revalidateOnFocus: true });
  return { employees: data?.items ?? null, error: error as ApiError | undefined, mutate };
}

export function useEmployeeFile(id: string | null) {
  const { data, error, mutate } = useSWR<{ item: EmployeeFile }>(id ? `/api/hr/employees/${id}` : null, fetchJson, { revalidateOnFocus: true });
  return { file: data?.item ?? null, error: error as ApiError | undefined, mutate };
}

export function useOwnFile(enabled = true) {
  const { data, error, mutate } = useSWR<{ item: EmployeeFile }>(enabled ? '/api/hr/me' : null, fetchJson, { revalidateOnFocus: true, shouldRetryOnError: false });
  return { file: data?.item ?? null, error: error as ApiError | undefined, mutate };
}

export type HrMember = { _id: string; name: string; email: string | null; phone: string | null; jobTitle: string | null; departmentKey: string | null };
export function useHrMembers(enabled = true) {
  const { data, mutate } = useSWR<{ items: HrMember[] }>(enabled ? '/api/hr/members' : null, fetchJson, { revalidateOnFocus: false });
  return { members: data?.items ?? [], mutate };
}

export function useOwnTime(range: { from: string; to: string }, enabled = true) {
  const { data, error, mutate } = useSWR<{ item: OwnTime }>(enabled ? `/api/hr/me/time?from=${range.from}&to=${range.to}` : null, fetchJson, { revalidateOnFocus: true, shouldRetryOnError: false });
  return { time: data?.item ?? null, error: error as ApiError | undefined, mutate };
}

export function useStaffTime(range: { from: string; to: string }, enabled = true) {
  const { data, error, mutate } = useSWR<{ item: StaffTime }>(enabled ? `/api/hr/time?from=${range.from}&to=${range.to}` : null, fetchJson, { revalidateOnFocus: true, keepPreviousData: true });
  return { time: data?.item ?? null, error: error as ApiError | undefined, mutate };
}

export function useClaimCategories(enabled = true) {
  const { data } = useSWR<{ items: Array<{ _id: string; en: string; fr: string }> }>(enabled ? '/api/hr/me/expenses' : null, fetchJson, { revalidateOnFocus: false, shouldRetryOnError: false });
  return data?.items ?? [];
}

/** Who already has a payslip for that month (« 2026-12 »). */
export function usePayslipsSent(month: string, enabled = true) {
  const { data, mutate } = useSWR<{ items: string[] }>(enabled && /^\d{4}-\d{2}$/.test(month) ? `/api/hr/payslips?month=${month}` : null, fetchJson, { revalidateOnFocus: true });
  return { sent: data?.items ?? [], mutate };
}
