'use client';

import useSWR from 'swr';

import { buildKey } from '@/hooks/business-query';
import { fetchJson } from '@/hooks/useCustomFields';

export type SupplierOption = { _id: string; name: string; email: string | null };

type SupplierRow = { _id: string; fullName?: string; companyName?: string; email?: string | null };
type SuppliersResponse = { success: boolean; data: SupplierRow[] };

/**
 * M06/F1–F2: suppliers for the material form and the purchase-order filters (GET /api/suppliers, suppliers:view,
 * sorted by name, first 100 matches of `search`). Disabled without the right: the pickers then hide themselves.
 */
export function useSupplierOptions(search: string, enabled = true) {
  const key = enabled ? buildKey('/api/suppliers', { search: search.trim(), limit: 100, sortBy: 'fullName', sortOrder: 'asc' }) : null;
  const { data, error, isLoading } = useSWR<SuppliersResponse>(key, fetchJson, { revalidateOnFocus: false, keepPreviousData: true });
  const suppliers: SupplierOption[] = (data?.data ?? []).map((row) => ({ _id: String(row._id), name: row.companyName || row.fullName || '', email: row.email || null }));
  return { suppliers, isLoading, error };
}
