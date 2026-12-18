'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';

import { AgendaHeader } from '@/components/agenda/AgendaHeader';
import { CalendarWorkspace } from '@/components/calendar/CalendarWorkspace';
import CrmShell from '@/components/crm-shell';
import { useLocale } from '@/components/providers/locale-provider';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuthMe } from '@/hooks/useAuthMe';
import { AGENDA_MODES, type AgendaMode } from '@/lib/calendar/feed-rules';
import { translate } from '@/lib/i18n/messages';
import { usesVehicles } from '@/lib/industry/modules';
import type { PermissionModuleKey } from '@/lib/permissions';
import { replaceQueryParam } from '@/hooks/business-query';
import { canAccessCrmPath, getDefaultCrmLandingPath, hasModuleActionAccess } from '@/lib/route-access';

const MODE_KEY = 'crm.calendar.mode.v1';

/** ?tab= first, then the last agenda tab of this browser. */
function initialMode(tab: string | null | undefined): AgendaMode {
  if ((AGENDA_MODES as readonly string[]).includes(String(tab))) return tab as AgendaMode;
  try {
    const stored = window.localStorage.getItem(MODE_KEY);
    if ((AGENDA_MODES as readonly string[]).includes(String(stored))) return stored as AgendaMode;
  } catch {
    // Storage unavailable.
  }
  return 'general';
}

/** Roles that see every appointment (M03-D23), so they get the person filter. */
const SEE_ALL_EVENT_ROLES = new Set(['super_admin', 'administrator', 'manager']);

function CalendarPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { locale } = useLocale();
  const { user, loading: authLoading } = useAuthMe();
  const access = (moduleKey: PermissionModuleKey, action: 'view' | 'create' | 'edit' | 'delete' | 'manage') =>
    hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey, action });
  const canView = access('calendar', 'view');
  const canPlan = canAccessCrmPath('/planning', user?.role, user?.modulePermissions, user?.featureFlags);
  const [mode, setMode] = useState<AgendaMode>(() => (typeof window !== 'undefined' ? initialMode(searchParams?.get('tab')) : 'general'));

  useEffect(() => {
    if (searchParams?.get('tab') === 'planning') router.replace('/planning');
  }, [router, searchParams]);

  function changeMode(next: AgendaMode) {
    setMode(next);
    replaceQueryParam('tab', next);
    try {
      window.localStorage.setItem(MODE_KEY, next);
    } catch {
      // Storage unavailable: the tab still applies for this visit.
    }
  }

  useEffect(() => {
    if (!authLoading && !canView) router.replace(getDefaultCrmLandingPath(user?.role, user?.modulePermissions, user?.featureFlags, user?.hiddenModules));
  }, [authLoading, canView, router, user?.featureFlags, user?.hiddenModules, user?.modulePermissions, user?.role]);

  const title = translate(locale, 'calendar.title');
  if (authLoading) {
    return (
      <CrmShell title={title}>
        <Skeleton className="h-96 w-full rounded-2xl" />
      </CrmShell>
    );
  }
  if (!canView) return null;

  return (
    <CrmShell title={title}>
      <div className="space-y-3">
        <AgendaHeader locale={locale} active={mode} showAgenda showPlanning={canPlan} workshop={usesVehicles(user)} onAgendaTab={changeMode} />
        <CalendarWorkspace
          mode={mode}
          syncQuery
          initialView={searchParams?.get('view') ?? null}
          initialDate={searchParams?.get('date') ?? null}
          openEventId={searchParams?.get('event') ?? null}
          permissions={{
            canCreate: access('calendar', 'create'),
            canEdit: access('calendar', 'edit'),
            canDelete: access('calendar', 'delete'),
            canFilterUsers: access('calendar', 'manage') || SEE_ALL_EVENT_ROLES.has(String(user?.role ?? '')),
            canViewUsers: access('users', 'view'),
            canViewTasks: access('tasks', 'view'),
            canViewClients: access('clients', 'view'),
            canViewProjects: access('projects', 'view'),
          }}
        />
      </div>
    </CrmShell>
  );
}

export default function CalendarPage() {
  return (
    <Suspense fallback={null}>
      <CalendarPageContent />
    </Suspense>
  );
}
