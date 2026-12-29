'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDebounced } from '@/hooks/useDebounced';
import { localizeServerMessage } from "@/lib/i18n/client-locale";

export interface ClientOption {
  _id: string;
  clientType?: 'company' | 'individual';
  fullName: string;
  title?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  addressDetails?: {
    street?: string | null;
    postalCode?: string | null;
    city?: string | null;
    country?: string | null;
  } | null;
  companyName?: string | null;
  vatNumber?: string | null;
  rcsNumber?: string | null;
  businessAuthorizationNumber?: string | null;
  matriculeNumber?: string | null;
  bankName?: string | null;
  iban?: string | null;
  responsibleEmail?: string | null;
  billingEmail?: string | null;
  companyPhone?: string | null;
  privatePhone?: string | null;
  mobilePhone?: string | null;
  additionalDescription?: string | null;
}

interface ClientsApiResponse {
  success: boolean;
  message?: string;
  data?: ClientOption[];
}

const PAGE = '/api/clients?page=1&limit=100&sortBy=fullName&sortOrder=asc';

async function loadClients(url: string): Promise<ClientOption[]> {
  const response = await fetch(url, { cache: 'no-store' });
  const payload = (await response.json()) as ClientsApiResponse;
  if (!response.ok || !payload.success) {
    throw new Error(localizeServerMessage(payload.message || 'Failed to load clients'));
  }
  return payload.data ?? [];
}

/**
 * The first 100 clients by name. Client report 28 Dec 2026 UX-24, for a selector that needs whole client records in a
 * company with more of them:
 *  - `search`: the clients that match, among all of them (sent 300 ms after the last key);
 *  - `selectedId`: the client already chosen is added when it is not in that page.
 */
export function useClients({ search = '', selectedId = null }: { search?: string; selectedId?: string | null } = {}) {
  const [page, setPage] = useState<ClientOption[]>([]);
  const [selected, setSelected] = useState<ClientOption | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const request = useRef(0);
  const term = useDebounced(search.trim());

  const refetch = useCallback(async () => {
    const current = ++request.current;
    setLoading(true);
    setError(null);

    try {
      const rows = await loadClients(term ? `${PAGE}&search=${encodeURIComponent(term)}` : PAGE);
      // An older, slower answer never replaces the latest one.
      if (current === request.current) setPage(rows);
    } catch (fetchError) {
      if (current !== request.current) return;
      setPage([]);
      setError(fetchError instanceof Error ? fetchError.message : 'Failed to load clients');
    } finally {
      if (current === request.current) setLoading(false);
    }
  }, [term]);

  useEffect(() => {
    refetch();
  }, [refetch]);

  const missingId = selectedId && !loading && selected?._id !== selectedId && !page.some((client) => client._id === selectedId) ? selectedId : null;
  useEffect(() => {
    if (!missingId) return;
    let cancelled = false;
    void (async () => {
      const response = await fetch(`/api/clients/${missingId}`, { cache: 'no-store' }).catch(() => null);
      const payload = (await response?.json().catch(() => null)) as { data?: { client?: ClientOption } } | null;
      if (!cancelled && response?.ok && payload?.data?.client) setSelected(payload.data.client);
    })();
    return () => {
      cancelled = true;
    };
  }, [missingId]);

  const clients = useMemo(
    () => (selected && selected._id === selectedId && !page.some((client) => client._id === selected._id) ? [selected, ...page] : page),
    [page, selected, selectedId]
  );

  return {
    clients,
    loading,
    error,
    refetch,
  };
}
