'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

import CrmShell from '@/components/crm-shell';
import { DocumentsWorkspace } from '@/components/documents/DocumentsWorkspace';
import { useLocale } from '@/components/providers/locale-provider';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuthMe } from '@/hooks/useAuthMe';
import { translate } from '@/lib/i18n/messages';
import type { PermissionModuleKey } from '@/lib/permissions';
import { getDefaultCrmLandingPath, hasModuleActionAccess } from '@/lib/route-access';

export default function DocumentsPage() {
  const router = useRouter();
  const { locale } = useLocale();
  const { user, loading: authLoading } = useAuthMe();
  const access = (moduleKey: PermissionModuleKey, action: 'view' | 'create' | 'edit' | 'delete' | 'manage') =>
    hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey, action });
  const canView = access('documents', 'view');

  useEffect(() => {
    if (!authLoading && !canView) router.replace(getDefaultCrmLandingPath(user?.role, user?.modulePermissions, user?.featureFlags, user?.hiddenModules));
  }, [authLoading, canView, router, user?.featureFlags, user?.hiddenModules, user?.modulePermissions, user?.role]);

  const title = translate(locale, 'documents.entityNamePlural');
  if (authLoading) {
    return (
      <CrmShell title={title}>
        <Skeleton className="h-72 w-full rounded-2xl" />
      </CrmShell>
    );
  }
  if (!canView) return null;

  return (
    <CrmShell title={title}>
      <div className="space-y-4">
        <div>
          <h1 className="font-heading text-2xl font-bold tracking-tight">{title}</h1>
          <p className="mt-0.5 text-sm text-muted-foreground">{translate(locale, 'documents.ui.subtitle')}</p>
        </div>
        <DocumentsWorkspace
          permissions={{
            canCreate: access('documents', 'create'),
            canEdit: access('documents', 'edit'),
            canDelete: access('documents', 'delete'),
            canViewProjects: access('projects', 'view'),
            canViewClients: access('clients', 'view'),
          }}
        />
      </div>
    </CrmShell>
  );
}
