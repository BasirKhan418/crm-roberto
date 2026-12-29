'use client';

import type { CompanyFeatureFlags } from '@/lib/company-features';
import type { ModulePermissionsMap } from '@/lib/permissions';
import type { LicenceSummary } from '@/lib/modules/resolve-entitlements';
import type { TerminologyMap } from '@/lib/terminology-client';
import { AUTH_REFRESH_EVENT, AUTH_REFRESH_STORAGE_KEY } from '@/lib/auth-refresh';
import { useEffect } from 'react';
import useSWR, { mutate as globalMutate } from 'swr';

const AUTH_REVALIDATE_INTERVAL_MS = 30000;
export const AUTH_ME_KEY = '/api/me';

interface AuthUser {
  id: string;
  name: string;
  email: string;
  locale?: 'en' | 'fr';
  isOnboardingComplete?: boolean;
  role?: string;
  companyId?: string | null;
  featureFlags?: CompanyFeatureFlags;
  modulePermissions?: ModulePermissionsMap;
  /** M09/B2: modules the company hid from its menus (hidden ≠ disabled: pages and APIs stay reachable). */
  hiddenModules?: string[];
  /** M09/B2: licence summary (banner). */
  licence?: LicenceSummary;
  /** M09/F1: company terminology merged with the applied templates (useTerm). */
  terminology?: TerminologyMap;
  /** Dashboard blocks of the company's industry, in order (lib/dashboard/blocks.ts). */
  dashboardWidgets?: string[];
  /** The company's trade (IndustryTemplate key), null when none was chosen. */
  industryKey?: string | null;
  /** Industry template moduleKeys: capabilities such as "vehicles", "fieldService" (lib/industry/modules.ts). */
  industryModules?: string[];
  /** Human resources (29 Dec 2026): an employee file is linked to this account (« My HR space »). */
  hasEmployeeFile?: boolean;
  /** Universal free trial (null / absent = the company never had it). */
  trial?: { phase: 'active' | 'expired' | 'converted'; endsAt: string; daysLeft: number; retentionEndsAt: string | null } | null;
}

interface UseAuthMeResult {
  user: AuthUser | null;
  loading: boolean;
}

/**
 * GET /api/me. Only an answer about the session settles it (M05/pre, M05-D16): a 2xx gives the user, a 4xx gives
 * null. A server error (5xx), a 429 or a failed fetch (network blip, or the browser aborting in-flight requests while
 * leaving the page, e.g. WebKit) throws, so SWR keeps the last known user, retries, and page guards never redirect on a
 * transient failure.
 */
async function fetchAuthMe(url: string): Promise<AuthUser | null> {
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) {
    if (response.status >= 500 || response.status === 429) throw new Error(`GET /api/me: ${response.status}`);
    return null;
  }
  const data = (await response.json().catch(() => ({}))) as { user?: AuthUser };
  return data.user ?? null;
}

/**
 * Forget the cached session. Call it when the session changes in this tab (login, logout, workspace creation,
 * invitation accepted) so the next page never shows the previous account's menu for a moment.
 */
export function resetAuthMeCache(): Promise<unknown> {
  return globalMutate(AUTH_ME_KEY, undefined, { revalidate: false });
}

/**
 * The signed-in CRM user, shared by every component through one SWR cache entry. Pages and the sidebar mount again on
 * each navigation (every page renders its own CrmShell), so a per-component fetch made the menu start empty and fill
 * in after /api/me answered. With the shared cache, the last known user is shown at once and refreshed in the
 * background (on mount, every 30 s while visible, on focus, and on the auth-refresh broadcast).
 */
export function useAuthMe(): UseAuthMeResult {
  const { data, isValidating, mutate } = useSWR<AuthUser | null>(AUTH_ME_KEY, fetchAuthMe, {
    refreshInterval: AUTH_REVALIDATE_INTERVAL_MS,
    refreshWhenHidden: false,
    revalidateOnFocus: true,
    revalidateOnReconnect: true,
    dedupingInterval: 2000,
    keepPreviousData: true,
  });

  useEffect(() => {
    function handleAuthRefresh() {
      void mutate();
    }

    function handleStorage(event: StorageEvent) {
      if (event.key === AUTH_REFRESH_STORAGE_KEY && event.newValue) {
        void mutate();
      }
    }

    window.addEventListener(AUTH_REFRESH_EVENT, handleAuthRefresh);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener(AUTH_REFRESH_EVENT, handleAuthRefresh);
      window.removeEventListener('storage', handleStorage);
    };
  }, [mutate]);

  // No answer yet → loading. A cached "signed out" answer is not trusted while a fresh request is running (the user may
  // have just signed in), so guards wait for it instead of redirecting to the login page.
  const loading = data === undefined || (data === null && isValidating);
  return { user: data ?? null, loading };
}
