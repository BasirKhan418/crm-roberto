'use client';

import { useCallback, useEffect, useState } from 'react';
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

export function useClients() {
  const [clients, setClients] = useState<ClientOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refetch = useCallback(async () => {
    setLoading(true);
    setError(null);

    try {
      const response = await fetch('/api/clients?page=1&limit=100&sortBy=fullName&sortOrder=asc', {
        cache: 'no-store',
      });

      const payload = (await response.json()) as ClientsApiResponse;
      if (!response.ok || !payload.success) {
        throw new Error(localizeServerMessage(payload.message || 'Failed to load clients'));
      }

      setClients(payload.data ?? []);
    } catch (fetchError) {
      setClients([]);
      setError(fetchError instanceof Error ? fetchError.message : 'Failed to load clients');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refetch();
  }, [refetch]);

  return {
    clients,
    loading,
    error,
    refetch,
  };
}
