'use client';

/**
 * Keeps a page and its company together (lib/workspace-client.ts): names the company on every write, and reloads when
 * the session now opens another one (switched in another tab, or this company suspended / removed the person).
 */
import { useEffect, useRef } from 'react';
import { toast } from 'sonner';

import { useLocale } from '@/components/providers/locale-provider';
import { useAuthMe } from '@/hooks/useAuthMe';
import { AUTH_REFRESH_STORAGE_KEY } from '@/lib/auth-refresh';
import { translate } from '@/lib/i18n/messages';
import { setPageCompany, takeMovedNotice } from '@/lib/workspace-client';

const PORTAL_CHECK_MS = 60_000;

export function WorkspaceGuard({ companyId, home }: { companyId: string | null | undefined; home: string }) {
  const { locale } = useLocale();
  const opened = useRef<string | null>(null);

  useEffect(() => {
    if (!companyId) return;
    if (opened.current && opened.current !== companyId) {
      // Still the previous company for the writes of this page: the server refuses them until the reload.
      window.location.assign(home);
      return;
    }
    opened.current = companyId;
    setPageCompany(companyId);
    const company = takeMovedNotice();
    if (company) toast.info(translate(locale, 'workspaces.moved', { company }), { duration: 8000 });
  }, [companyId, home, locale]);

  useEffect(
    () => () => {
      opened.current = null;
      setPageCompany(null);
    },
    []
  );

  return null;
}

export function CrmWorkspaceGuard() {
  const { user } = useAuthMe();
  return <WorkspaceGuard companyId={user?.companyId} home="/dashboard" />;
}

/** The portal reads its session on the server: check from time to time that it still opens the same company. */
export function PortalWorkspaceGuard({ companyId }: { companyId?: string | null }) {
  useEffect(() => {
    let stopped = false;
    async function check() {
      if (document.visibilityState !== 'visible') return;
      const response = await fetch('/api/accountant/auth/me', { cache: 'no-store' }).catch(() => null);
      if (stopped || !response) return;
      if (response.status === 401) {
        window.location.assign('/accountant-portal/login');
        return;
      }
      const body = (await response.json().catch(() => null)) as { user?: { companyId?: string | null } } | null;
      if (!stopped && body?.user?.companyId && body.user.companyId !== companyId) window.location.assign('/accountant-portal');
    }
    const onStorage = (event: StorageEvent) => {
      if (event.key === AUTH_REFRESH_STORAGE_KEY) void check();
    };
    // Nothing to show (this company no longer lets the accountant in): ask at once.
    if (!companyId) void check();
    const timer = window.setInterval(() => void check(), PORTAL_CHECK_MS);
    window.addEventListener('storage', onStorage);
    window.addEventListener('focus', check);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('focus', check);
    };
  }, [companyId]);

  return <WorkspaceGuard companyId={companyId} home="/accountant-portal" />;
}
