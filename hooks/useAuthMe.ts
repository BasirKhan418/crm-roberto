'use client';

import type { CompanyFeatureFlags } from '@/lib/company-features';
import type { ModulePermissionsMap } from '@/lib/permissions';
import type { LicenceSummary } from '@/lib/modules/resolve-entitlements';
import type { TerminologyMap } from '@/lib/terminology-client';
import { AUTH_REFRESH_EVENT, AUTH_REFRESH_STORAGE_KEY } from '@/lib/auth-refresh';
import { useCallback, useEffect, useRef, useState } from 'react';

const AUTH_REVALIDATE_INTERVAL_MS = 30000;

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
}

interface UseAuthMeResult {
  user: AuthUser | null;
  loading: boolean;
}

export function useAuthMe(): UseAuthMeResult {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const requestIdRef = useRef(0);
  const mountedRef = useRef(false);

  const loadMe = useCallback(async (options?: { silent?: boolean }) => {
    const silent = options?.silent === true;
    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;

    if (!silent) {
      setLoading(true);
    }

    const controller = new AbortController();
    // M05/pre (M05-D16): only an HTTP answer settles the session state. A thrown fetch (network blip, or the browser
    // aborting in-flight requests while leaving the page, e.g. WebKit) keeps the last known user and the loading flag,
    // so page guards never redirect to the landing page of an unknown role (/expenses) on a transient failure.
    let settled = false;

    try {
      const response = await fetch('/api/me', {
        signal: controller.signal,
        cache: 'no-store',
      });

      if (!mountedRef.current || requestId !== requestIdRef.current) {
        return;
      }

      settled = true;
      if (!response.ok) {
        setUser(null);
        return;
      }

      const data = (await response.json().catch(() => ({}))) as { user?: AuthUser };
      setUser(data.user ?? null);
    } catch {
      // Network error / aborted request: not an answer about the session (see above). The 30 s, focus and
      // visibility revalidations retry.
    } finally {
      if (settled && mountedRef.current && requestId === requestIdRef.current) {
        setLoading(false);
      }
    }

    return () => controller.abort();
  }, []);

  useEffect(() => {
    mountedRef.current = true;

    void loadMe();

    function handleAuthRefresh() {
      void loadMe({ silent: true });
    }

    function handleWindowFocus() {
      void loadMe({ silent: true });
    }

    function handleVisibilityChange() {
      if (document.visibilityState === 'visible') {
        void loadMe({ silent: true });
      }
    }

    function handleStorage(event: StorageEvent) {
      if (event.key === AUTH_REFRESH_STORAGE_KEY && event.newValue) {
        void loadMe({ silent: true });
      }
    }

    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadMe({ silent: true });
      }
    }, AUTH_REVALIDATE_INTERVAL_MS);

    window.addEventListener(AUTH_REFRESH_EVENT, handleAuthRefresh);
    window.addEventListener('focus', handleWindowFocus);
    window.addEventListener('storage', handleStorage);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      mountedRef.current = false;
      requestIdRef.current += 1;
      window.clearInterval(intervalId);
      window.removeEventListener(AUTH_REFRESH_EVENT, handleAuthRefresh);
      window.removeEventListener('focus', handleWindowFocus);
      window.removeEventListener('storage', handleStorage);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [loadMe]);

  return { user, loading };
}
