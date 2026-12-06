'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

import CrmShell from '@/components/crm-shell';
import { FieldWorkspace } from '@/components/field/field-workspace';
import { useLocale } from '@/components/providers/locale-provider';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuthMe } from '@/hooks/useAuthMe';
import { translate } from '@/lib/i18n/messages';
import { canAccessCrmPath, getDefaultCrmLandingPath, hasModuleActionAccess } from '@/lib/route-access';

export default function FieldPage() {
  const router = useRouter();
  const { locale } = useLocale();
  const { user, loading: authLoading } = useAuthMe();
  const canAccess = canAccessCrmPath('/field', user?.role, user?.modulePermissions, user?.featureFlags);
  const access = (moduleKey: 'checklists' | 'tasks' | 'absences', action: 'view' | 'create') =>
    hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey, action });

  useEffect(() => {
    if (!authLoading && !canAccess) router.replace(getDefaultCrmLandingPath(user?.role, user?.modulePermissions, user?.featureFlags, user?.hiddenModules));
  }, [authLoading, canAccess, router, user?.featureFlags, user?.hiddenModules, user?.modulePermissions, user?.role]);

  const title = translate(locale, 'field.ui.title');
  if (authLoading || !user) {
    return (
      <CrmShell title={title}>
        <Skeleton className="h-64 w-full rounded-2xl" />
      </CrmShell>
    );
  }
  if (!canAccess) return null;

  return (
    <CrmShell title={title}>
      <FieldWorkspace
        userName={user.name ?? ''}
        permissions={{ canCreateChecklist: access('checklists', 'create'), canViewTasks: access('tasks', 'view'), canRequestAbsence: access('absences', 'create') }}
      />
    </CrmShell>
  );
}
