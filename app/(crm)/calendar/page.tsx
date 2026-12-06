'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect } from 'react';

import { CalendarWorkspace } from '@/components/calendar/CalendarWorkspace';
import CrmShell from '@/components/crm-shell';
import { useLocale } from '@/components/providers/locale-provider';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuthMe } from '@/hooks/useAuthMe';
import { translate } from '@/lib/i18n/messages';
import type { PermissionModuleKey } from '@/lib/permissions';
import { getDefaultCrmLandingPath, hasModuleActionAccess } from '@/lib/route-access';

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
      <div className="space-y-4">
        <div>
          <h1 className="font-heading text-2xl font-bold tracking-tight">{title}</h1>
          <p className="mt-0.5 text-sm text-muted-foreground">{translate(locale, 'calendar.ui.subtitle')}</p>
        </div>
        <CalendarWorkspace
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
