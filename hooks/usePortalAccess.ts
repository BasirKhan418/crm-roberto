'use client';

import useSWR from 'swr';

import { sendBusinessRequest } from '@/hooks/business-query';
import { fetchJson, type ApiError } from '@/hooks/useCustomFields';

/** Garage portal (§18): client shapes of the portal-link routes (db/repository/portal.ts portalAccessView). */
export type PortalAccessItem = {
  _id: string;
  kind: 'customer' | 'claim';
  recipient: 'insurer' | 'expert' | 'other' | null;
  email: string | null;
  documentCount: number;
  status: 'active' | 'revoked' | 'expired';
  expiresAt: string;
  createdAt: string;
  lastAccessAt: string | null;
  accessCount: number;
  emailedAt: string | null;
  revokedAt: string | null;
};

export type PortalTarget = { kind: 'customer'; clientId: string } | { kind: 'claim'; claimId: string };

export const portalBasePath = (target: PortalTarget) => (target.kind === 'customer' ? `/api/clients/${target.clientId}/portal` : `/api/claims/${target.claimId}/portal`);

export function usePortalAccess(target: PortalTarget | null) {
  const query = useSWR<{ success: boolean; items: PortalAccessItem[] }>(target ? portalBasePath(target) : null, fetchJson);
  return { items: query.data?.items ?? [], isLoading: query.isLoading, error: query.error as ApiError | undefined, mutate: query.mutate };
}

export type PortalCreateBody = {
  email?: string | null;
  expiresInDays: number;
  send: boolean;
  message?: string | null;
  recipient?: 'insurer' | 'expert' | 'other';
  documentIds?: string[];
  locale?: 'en' | 'fr';
};

export const createPortalAccess = (target: PortalTarget, body: PortalCreateBody) => sendBusinessRequest<{ item: PortalAccessItem; url: string }>(portalBasePath(target), 'POST', body);

export const revokePortalAccess = (target: PortalTarget, accessId: string) => sendBusinessRequest<{ item: PortalAccessItem }>(`${portalBasePath(target)}/${accessId}`, 'DELETE');
