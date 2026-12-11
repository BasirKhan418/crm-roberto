'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';

import { XIcon } from 'lucide-react';

import CrmShell from '@/components/crm-shell';
import { useLocale } from '@/components/providers/locale-provider';
import { SupervisionView } from '@/components/tasks/SupervisionView';
import { TaskDetailPanel } from '@/components/tasks/TaskDetailPanel';
import { TaskWorkspace } from '@/components/tasks/TaskWorkspace';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { replaceQueryParam } from '@/hooks/business-query';
import { useAuthMe } from '@/hooks/useAuthMe';
import { useTermFor } from '@/hooks/useTerm';
import { useRefreshTasks } from '@/hooks/useTasks';
import { translate } from '@/lib/i18n/messages';
import type { PermissionModuleKey } from '@/lib/permissions';
import { getDefaultCrmLandingPath, hasModuleActionAccess } from '@/lib/route-access';
import { cn } from '@/lib/utils';

type Section = 'my' | 'all' | 'supervision';

function TasksPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `tasks.ui.${key}`, vars);
  const { user, loading: authLoading } = useAuthMe();
  // M09/F1: company terminology (unchanged labels without one).
  const { termOr } = useTermFor(user?.terminology);
  const access = (moduleKey: PermissionModuleKey, action: 'view' | 'create' | 'edit' | 'delete' | 'manage') =>
    hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey, action });
  const canView = access('tasks', 'view');
  const canManage = access('tasks', 'manage');
  const refresh = useRefreshTasks();
  const [section, setSection] = useState<Section>('my');
  const [person, setPerson] = useState<{ id: string; name: string } | null>(null);
  const openTaskId = searchParams?.get('task') ?? null;

  useEffect(() => {
    if (!authLoading && !canView) router.replace(getDefaultCrmLandingPath(user?.role, user?.modulePermissions, user?.featureFlags, user?.hiddenModules));
  }, [authLoading, canView, router, user?.featureFlags, user?.hiddenModules, user?.modulePermissions, user?.role]);

  const setTaskParam = (id: string | null) => replaceQueryParam('task', id);

  if (authLoading) {
    return (
      <CrmShell title={termOr(translate(locale, 'tasks.entityNamePlural'), 'task', { plural: true })}>
        <Skeleton className="h-72 w-full rounded-2xl" />
      </CrmShell>
    );
  }
  if (!canView) return null;

  const sections: Section[] = canManage ? ['my', 'all', 'supervision'] : ['my'];
  const labels: Record<Section, string> = { my: t('tabMy'), all: t('tabAll'), supervision: t('tabSupervision') };

  return (
    <CrmShell title={termOr(translate(locale, 'tasks.entityNamePlural'), 'task', { plural: true })}>
      <div className="space-y-4">
        <div>
          <h1 className="font-heading text-2xl font-bold tracking-tight">{termOr(translate(locale, 'tasks.entityNamePlural'), 'task', { plural: true })}</h1>
          <p className="mt-0.5 text-sm text-muted-foreground">{t('subtitle')}</p>
        </div>

        {sections.length > 1 ? (
          <div className="inline-flex max-w-full overflow-x-auto rounded-lg border bg-background p-1" role="group" aria-label={t('sections')}>
            {sections.map((value) => (
              <Button
                key={value}
                type="button"
                size="sm"
                variant={section === value ? 'default' : 'ghost'}
                aria-pressed={section === value}
                className="min-h-9 whitespace-nowrap"
                onClick={() => {
                  setSection(value);
                  if (value !== 'all') setPerson(null);
                }}
                data-testid={`task-tab-${value}`}
              >
                {labels[value]}
              </Button>
            ))}
          </div>
        ) : null}

        {section === 'supervision' ? (
          <SupervisionView
            onSelectUser={(selected) => {
              setPerson(selected);
              setSection('all');
            }}
            onOpenTask={setTaskParam}
          />
        ) : (
          <>
            {section === 'all' && person ? (
              <div className={cn('inline-flex items-center gap-2 rounded-full border bg-card px-3 py-1 text-sm')} data-testid="task-person-filter">
                {t('filteredBy', { name: person.name })}
                <Button type="button" variant="ghost" size="icon" className="size-7" aria-label={t('showEveryone')} onClick={() => setPerson(null)}>
                  <XIcon className="size-3.5" aria-hidden />
                </Button>
              </div>
            ) : null}
            <TaskWorkspace
              key={`${section}-${person?.id ?? ''}`}
              assigneeId={section === 'my' ? 'me' : person?.id}
              userId={user?.id}
              canEdit={access('tasks', 'edit')}
              canCreate={access('tasks', 'create')}
              canViewProjects={access('projects', 'view')}
              canAssignOthers={canManage}
              onOpenTask={setTaskParam}
            />
          </>
        )}
      </div>

      {openTaskId ? (
        <TaskDetailPanel
          key={openTaskId}
          taskId={openTaskId}
          userId={user?.id}
          canEdit={access('tasks', 'edit')}
          canDelete={access('tasks', 'delete')}
          canManage={canManage}
          onClose={() => setTaskParam(null)}
          onChanged={refresh}
        />
      ) : null}
    </CrmShell>
  );
}

/** M03/F3: /tasks (My tasks | All | Supervision); ?task=<id> opens the detail (bell links, D19). */
export default function TasksPage() {
  return (
    <Suspense fallback={null}>
      <TasksPageContent />
    </Suspense>
  );
}
