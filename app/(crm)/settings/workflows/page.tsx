'use client';

import { useState } from 'react';

import { InfoIcon, PencilIcon, PlusIcon, PowerIcon, PowerOffIcon } from 'lucide-react';
import { toast } from 'sonner';
import useSWR, { useSWRConfig } from 'swr';

import { useLocale } from '@/components/providers/locale-provider';
import EmptyState from '@/components/ui/EmptyState';
import ErrorMessage from '@/components/ui/ErrorMessage';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Drawer, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from '@/components/ui/drawer';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { WorkflowBuilder, type WorkflowBuilderUser } from '@/components/workflows/WorkflowBuilder';
import { localizedName, resolveWorkflowMessage, workflowText, WorkflowStepper, type Locale } from '@/components/workflows/workflow-ui';
import { useIsMobile } from '@/hooks/use-mobile';
import { useAuthMe } from '@/hooks/useAuthMe';
import { useBusinessCenterAvailable } from '@/hooks/useBusinessCenterAvailable';
import { fetchJson } from '@/hooks/useCustomFields';
import { sendWorkflowRequest, useWorkflows, workflowsKey, type WorkflowItem } from '@/hooks/useWorkflows';
import { hasModuleActionAccess } from '@/lib/route-access';
import { WORKFLOW_ENTITIES, type WorkflowEntity } from '@/lib/workflows/constants';
import { cn } from '@/lib/utils';

const BUSINESS_CENTER_ENTITIES = new Set<WorkflowEntity>(['project', 'task']);

type UsersResponse = {
  success: boolean;
  users?: Array<{ _id: string; name: string; role?: string; accessRevokedAt?: string | null; invitationStatus?: string | null }>;
};

/** Company users for "notify users" / task assignee (only readable with users:view; null otherwise). */
function useCompanyUsers(enabled: boolean): WorkflowBuilderUser[] | null {
  const { data, error } = useSWR<UsersResponse>(enabled ? '/api/settings/users' : null, fetchJson, { revalidateOnFocus: false, shouldRetryOnError: false });
  if (!enabled || error || !data?.users) return null;
  return data.users
    .filter((user) => !user.accessRevokedAt && user.invitationStatus !== 'revoked' && user.role !== 'external_accountant')
    .map((user) => ({ _id: String(user._id), name: user.name, role: user.role }));
}

function WorkflowCard({
  workflow,
  locale,
  canManage,
  onEdit,
  onToggle,
}: {
  workflow: WorkflowItem;
  locale: Locale;
  canManage: boolean;
  onEdit: () => void;
  onToggle: () => void;
}) {
  const t = workflowText(locale);
  const steps = [...workflow.steps].sort((a, b) => a.order - b.order);
  return (
    <li
      className={cn('space-y-3 rounded-xl border bg-card p-4 shadow-sm', workflow.isActive ? 'border-primary/40' : 'border-border/60')}
      data-testid={workflow.isActive ? 'wf-active-card' : `wf-row-${workflow._id}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="truncate font-semibold">{localizedName(workflow.name, locale)}</h3>
            <Badge variant={workflow.isActive ? 'default' : 'outline'}>{workflow.isActive ? t('active') : t('inactive')}</Badge>
          </div>
          <p className="text-xs text-muted-foreground">{t('stepsCount', { count: workflow.steps.length })}</p>
        </div>
        <div className="flex flex-wrap gap-1">
          <Button type="button" variant="ghost" size="sm" onClick={onEdit} data-testid="wf-edit">
            <PencilIcon className="size-4" aria-hidden /> {t('edit')}
          </Button>
          {canManage ? (
            <Button
              type="button"
              variant={workflow.isActive ? 'ghost' : 'outline'}
              size="sm"
              onClick={onToggle}
              data-testid={workflow.isActive ? 'wf-deactivate' : 'wf-activate'}
            >
              {workflow.isActive ? <PowerOffIcon className="size-4" aria-hidden /> : <PowerIcon className="size-4" aria-hidden />}
              {workflow.isActive ? t('deactivate') : t('activate')}
            </Button>
          ) : null}
        </div>
      </div>
      <WorkflowStepper steps={steps} locale={locale} />
    </li>
  );
}

function EntityPanel({
  entity,
  locale,
  canManage,
  users,
}: {
  entity: WorkflowEntity;
  locale: Locale;
  canManage: boolean;
  users: WorkflowBuilderUser[] | null;
}) {
  const t = workflowText(locale);
  const isMobile = useIsMobile();
  const { mutate: globalMutate } = useSWRConfig();
  const { workflows, isLoading, error, mutate } = useWorkflows(entity);
  const businessCenter = useBusinessCenterAvailable(true);
  // undefined = closed, null = creating, item = editing
  const [editing, setEditing] = useState<WorkflowItem | null | undefined>(undefined);
  const [toggling, setToggling] = useState<WorkflowItem | null>(null);
  const active = workflows.find((workflow) => workflow.isActive) ?? null;
  const inactive = workflows.filter((workflow) => !workflow.isActive);

  async function refresh() {
    await mutate();
    // Record pages and lists read the active workflow under this key.
    await globalMutate(workflowsKey(entity, true));
  }

  async function confirmToggle() {
    const target = toggling;
    setToggling(null);
    if (!target) return;
    const result = await sendWorkflowRequest(`/api/workflows/${target._id}/${target.isActive ? 'deactivate' : 'activate'}`, 'POST');
    if (!result.ok) {
      toast.error(resolveWorkflowMessage(locale, result.message, t('activationFailed')));
      return;
    }
    toast.success(target.isActive ? t('deactivated') : t('activated'));
    await refresh();
  }

  const formOpen = editing !== undefined;
  const formTitle = editing ? t('builderEditTitle') : t('builderCreateTitle');
  const form = formOpen ? (
    <WorkflowBuilder
      key={editing?._id ?? 'new'}
      entity={entity}
      workflow={editing ?? null}
      locale={locale}
      canManage={canManage}
      users={users}
      taskModuleAvailable={businessCenter === true}
      onCancel={() => setEditing(undefined)}
      onSaved={(_item, mode) => {
        toast.success(mode === 'create' ? t('created') : t('updated'));
        setEditing(undefined);
        void refresh();
      }}
    />
  ) : null;

  return (
    <div className="space-y-4">
      {BUSINESS_CENTER_ENTITIES.has(entity) && businessCenter === false ? (
        <p className="flex items-start gap-1.5 rounded-lg bg-muted/50 px-3 py-2 text-sm text-muted-foreground" data-testid="wf-business-center-note">
          <InfoIcon className="mt-0.5 size-4 shrink-0" aria-hidden /> {t('businessCenterNote')}
        </p>
      ) : null}

      {canManage ? (
        <div className="flex justify-end">
          <Button type="button" onClick={() => setEditing(null)} data-testid="wf-create">
            <PlusIcon className="size-4" aria-hidden /> {t('create')}
          </Button>
        </div>
      ) : null}

      {isLoading ? (
        <div className="space-y-2" aria-busy="true">
          <Skeleton className="h-28 w-full rounded-xl" />
          <Skeleton className="h-20 w-full rounded-xl" />
        </div>
      ) : error ? (
        <div className="space-y-2">
          <ErrorMessage message={t('loadFailed')} />
          <Button type="button" variant="outline" size="sm" onClick={() => void mutate()}>
            {t('retry')}
          </Button>
        </div>
      ) : (
        <>
          {active ? (
            <ul>
              <WorkflowCard workflow={active} locale={locale} canManage={canManage} onEdit={() => setEditing(active)} onToggle={() => setToggling(active)} />
            </ul>
          ) : (
            <div data-testid="wf-empty">
              <EmptyState message={t('noWorkflow')} />
            </div>
          )}
          {inactive.length > 0 ? (
            <section className="space-y-2" aria-labelledby={`wf-inactive-${entity}`}>
              <h3 id={`wf-inactive-${entity}`} className="text-sm font-semibold text-muted-foreground">
                {t('otherWorkflows')}
              </h3>
              <ul className="space-y-2">
                {inactive.map((workflow) => (
                  <WorkflowCard
                    key={workflow._id}
                    workflow={workflow}
                    locale={locale}
                    canManage={canManage}
                    onEdit={() => setEditing(workflow)}
                    onToggle={() => setToggling(workflow)}
                  />
                ))}
              </ul>
            </section>
          ) : null}
        </>
      )}

      {isMobile ? (
        <Drawer open={formOpen} onOpenChange={(open) => !open && setEditing(undefined)}>
          <DrawerContent className="h-[calc(var(--app-viewport-height)-0.75rem)]">
            <DrawerHeader>
              <DrawerTitle>{formTitle}</DrawerTitle>
              <DrawerDescription>{t('builderDescription')}</DrawerDescription>
            </DrawerHeader>
            {form}
          </DrawerContent>
        </Drawer>
      ) : (
        <Sheet open={formOpen} onOpenChange={(open) => !open && setEditing(undefined)}>
          <SheetContent side="right" className="w-full gap-0 sm:max-w-4xl data-[side=right]:sm:max-w-4xl">
            <SheetHeader>
              <SheetTitle>{formTitle}</SheetTitle>
              <SheetDescription>{t('builderDescription')}</SheetDescription>
            </SheetHeader>
            {form}
          </SheetContent>
        </Sheet>
      )}

      <AlertDialog open={Boolean(toggling)} onOpenChange={(open) => !open && setToggling(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{toggling?.isActive ? t('deactivateTitle') : t('activateTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{toggling?.isActive ? t('deactivateDescription') : t('activateDescription')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
            <AlertDialogAction data-testid="wf-confirm" onClick={() => void confirmToggle()}>
              {toggling?.isActive ? t('deactivate') : t('activate')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/** M02/F6: /settings/workflows. One tab per entity: the active workflow, inactive drafts, builder. */
export default function WorkflowsSettingsPage() {
  const { locale } = useLocale();
  const { user } = useAuthMe();
  const t = workflowText(locale);
  const canManage = hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey: 'workflows', action: 'manage' });
  const canListUsers = hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey: 'users', action: 'view' });
  const users = useCompanyUsers(Boolean(user) && canManage && canListUsers);
  const [entity, setEntity] = useState<WorkflowEntity>('quote');

  return (
    <div className="space-y-5">
      <div className="space-y-1">
        <h2 className="text-lg font-semibold">{t('pageTitle')}</h2>
        <p className="text-sm text-muted-foreground">{t('pageDescription')}</p>
        {user && !canManage ? (
          <p className="flex items-center gap-1.5 text-sm text-muted-foreground" data-testid="wf-read-only">
            <InfoIcon className="size-4" aria-hidden /> {t('readOnly')}
          </p>
        ) : null}
      </div>

      <Tabs value={entity} onValueChange={(value) => setEntity(value as WorkflowEntity)}>
        <div className="no-scrollbar -mx-1 overflow-x-auto px-1">
          <TabsList className="w-max">
            {WORKFLOW_ENTITIES.map((item) => (
              <TabsTrigger key={item} value={item} data-testid={`wf-tab-${item}`}>
                {t(`entities.${item}`)}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        {WORKFLOW_ENTITIES.map((item) => (
          <TabsContent key={item} value={item} className="pt-3">
            {entity === item ? <EntityPanel entity={item} locale={locale} canManage={canManage} users={users} /> : null}
          </TabsContent>
        ))}
      </Tabs>
    </div>
  );
}
