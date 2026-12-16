'use client';

import useSWR from 'swr';

import { fetchJson } from '@/hooks/useCustomFields';
import type { ClientRole } from '@/lib/clients/roles';

export type ContactOption = { _id: string; name: string };

type ClientsPayload = { success: boolean; data?: Array<{ _id: string; fullName?: string | null; companyName?: string | null }> };

/**
 * The contacts holding one role (insurers, leasing companies…), sorted by name: GET /api/clients?role=. Without a role,
 * every contact. `enabled` false: no request.
 */
export function useContactsByRole(role: ClientRole | null, enabled = true) {
  const key = enabled ? `/api/clients?page=1&limit=100&sortBy=fullName&sortOrder=asc${role ? `&role=${role}` : ''}` : null;
  const query = useSWR<ClientsPayload>(key, fetchJson, { revalidateOnFocus: false });
  const contacts: ContactOption[] = (query.data?.data ?? []).map((row) => ({ _id: row._id, name: row.companyName || row.fullName || '—' }));
  return { contacts, isLoading: query.isLoading, mutate: query.mutate };
}
