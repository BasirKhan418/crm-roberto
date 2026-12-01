'use client';

import useSWR from 'swr';

import { fetchJson } from '@/hooks/useCustomFields';

export type CompanyUserOption = { _id: string; name: string; role?: string };

type UsersResponse = {
  success: boolean;
  users?: Array<{ _id: string; name: string; role?: string; accessRevokedAt?: string | null; invitationStatus?: string | null }>;
};

/**
 * M03/F2: active company users for the Business Center pickers (manager, team, assignee, attendees).
 * GET /api/settings/users needs users:view: `users` is null when the caller cannot list them (403).
 */
export function useCompanyUsers(enabled = true): { users: CompanyUserOption[] | null; isLoading: boolean } {
  const { data, error, isLoading } = useSWR<UsersResponse>(enabled ? '/api/settings/users' : null, fetchJson, {
    revalidateOnFocus: false,
    shouldRetryOnError: false,
  });
  if (!enabled || error || !data?.users) return { users: null, isLoading: enabled && isLoading };
  const users = data.users
    .filter((user) => !user.accessRevokedAt && user.invitationStatus !== 'revoked' && user.role !== 'external_accountant')
    .map((user) => ({ _id: String(user._id), name: user.name, role: user.role }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return { users, isLoading: false };
}
