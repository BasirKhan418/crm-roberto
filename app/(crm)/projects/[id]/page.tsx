'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';

import { ArrowLeftIcon, FileTextIcon, LockIcon, PencilIcon, ReceiptTextIcon, Trash2Icon } from 'lucide-react';
import { toast } from 'sonner';
import { useSWRConfig } from 'swr';

import { CalendarWorkspace } from '@/components/calendar/CalendarWorkspace';
import CrmShell from '@/components/crm-shell';
import { DocumentsWorkspace } from '@/components/documents/DocumentsWorkspace';
import { ProjectMessagesTab } from '@/components/projects/chat/ProjectMessagesTab';
import { ProjectDecisionsTab } from '@/components/projects/ProjectDecisionsTab';
import { ProjectFinanceTab } from '@/components/projects/ProjectFinanceTab';
import { ProjectForm } from '@/components/projects/ProjectForm';
import { ProjectLinksTab, type LinkType } from '@/components/projects/ProjectLinksTab';
import { ProjectOverviewTab } from '@/components/projects/ProjectOverviewTab';
import { ProjectStatusControl } from '@/components/projects/ProjectStatusControl';
import { ProjectTimeTab } from '@/components/projects/ProjectTimeTab';
import { SubmittedQuoteEntry, type SubmittedQuote } from '@/components/projects/SubmittedQuoteEntry';
import { WorkItemsTab } from '@/components/projects/work-items-tab';
import { RepairOrderNextStepHint } from '@/components/garage/RepairOrderNextStepHint';
import { TaskDetailPanel } from '@/components/tasks/TaskDetailPanel';
import { TaskWorkspace } from '@/components/tasks/TaskWorkspace';
import { useLocale } from '@/components/providers/locale-provider';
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
import { Button } from '@/components/ui/button';
import EmptyState from '@/components/ui/EmptyState';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useNavigationGuard } from '@/components/navigation/NavigationGuardProvider';

// M06-D13: the M06 tabs load on demand, so they add nothing to the project page's first-load JS (Messages lazy-loads inside).
const tabFallback = () => <Skeleton className="h-40 w-full" />;
const ProjectMaterialsTab = dynamic(() => import('@/components/projects/materials/ProjectMaterialsTab').then((module) => module.ProjectMaterialsTab), { ssr: false, loading: tabFallback });
const ProjectPhotosTab = dynamic(() => import('@/components/projects/media/ProjectPhotosTab').then((module) => module.ProjectPhotosTab), { ssr: false, loading: tabFallback });
const ProjectHistoryTab = dynamic(() => import('@/components/projects/media/ProjectHistoryTab').then((module) => module.ProjectHistoryTab), { ssr: false, loading: tabFallback });
// M07: progress, amendments, billing, completion tabs (lazy, like M06-D13).
const ProjectProgressTab = dynamic(() => import('@/components/projects/progress/ProjectProgressTab').then((module) => module.ProjectProgressTab), { ssr: false, loading: tabFallback });
// Site journal: the daily site reports (lazy, like the M07 tabs).
const ProjectClientReportsTab = dynamic(() => import('@/components/projects/client-reports/ProjectClientReportsTab').then((module) => module.ProjectClientReportsTab), { ssr: false, loading: tabFallback });
const ProjectJournalTab = dynamic(() => import('@/components/projects/journal/ProjectJournalTab').then((module) => module.ProjectJournalTab), { ssr: false, loading: tabFallback });
const ProjectAmendmentsTab = dynamic(() => import('@/components/projects/amendments/ProjectAmendmentsTab').then((module) => module.ProjectAmendmentsTab), { ssr: false, loading: tabFallback });
const ProjectBillingTab = dynamic(() => import('@/components/projects/billing/ProjectBillingTab').then((module) => module.ProjectBillingTab), { ssr: false, loading: tabFallback });
const ClaimsList = dynamic(() => import('@/components/garage/claims/ClaimsList').then((module) => module.ClaimsList), { ssr: false, loading: tabFallback });
const ReceptionTab = dynamic(() => import('@/components/garage/ReceptionTab').then((module) => module.ReceptionTab), { ssr: false, loading: tabFallback });
const ProjectCompletionTab = dynamic(() => import('@/components/projects/completion/ProjectCompletionTab').then((module) => module.ProjectCompletionTab), { ssr: false, loading: tabFallback });
import { apiMessageText, replaceQueryParam, sendBusinessRequest } from '@/hooks/business-query';
import { useAuthMe } from '@/hooks/useAuthMe';
import { useTermFor } from '@/hooks/useTerm';
import { useProject } from '@/hooks/useProject';
import { useCompanyUsers } from '@/hooks/useCompanyUsers';
import { useRefreshTasks, useTaskAssignees } from '@/hooks/useTasks';
import { showsConstruction, showsSiteWork, usesVehicles } from '@/lib/industry/modules';
import { translate } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';
import type { PermissionModuleKey } from '@/lib/permissions';
import { canDeleteProject, isProjectLockedFor } from '@/lib/projects/status';
import { PROJECT_TABS, projectTabGroups, type ProjectTab } from '@/lib/projects/tab-groups';
import { canAccessCrmPath, getDefaultCrmLandingPath, hasModuleActionAccess } from '@/lib/route-access';

// Tabs whose module the user cannot use are not rendered; order and groups in lib/projects/tab-groups.ts.
/** Garages: the workshop names of the shared tabs (automotive requirements §8 and §14). */
const GARAGE_TAB_LABELS: Partial<Record<ProjectTab, string>> = {
  amendments: 'garage.repairOrder.tabs.amendments',
  completion: 'garage.repairOrder.tabs.completion',
  reception: 'garage.repairOrder.tabs.reception',
  claims: 'garage.repairOrder.tabs.claims',
};

const M06_TAB_LABELS: Partial<Record<ProjectTab, string>> = {
  materials: 'materials.entityNamePlural',
  photos: 'projectMedia.entityNamePlural',
  history: 'projectMedia.historyTab',
  messages: 'projectChat.messagesTab',
  progress: 'progress.tabLabel',
  journal: 'dailyReports.tabLabel',
  clientReports: 'clientReports.tabLabel',
  amendments: 'amendments.tabLabel',
  billing: 'billing.tabLabel',
  completion: 'completion.tabLabel',
};

/** Query of a new quote / invoice of the repair order: customer, repair order and its vehicle. */
function documentQuery(project: { _id: string; clientId: string; vehicleId?: string | null }): string {
  const query = new URLSearchParams({ clientId: String(project.clientId), projectId: project._id });
  if (project.vehicleId) query.set('vehicleId', String(project.vehicleId));
  return query.toString();
}

export default function ProjectDetailPage() {
  const params = useParams<{ id: string }>();
  const id = params?.id ?? null;
  const router = useRouter();
  const searchParams = useSearchParams();
  const navigationGuard = useNavigationGuard();
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `projects.ui.${key}`, vars);
  const { user, loading: authLoading } = useAuthMe();
  // M09/F1: company terminology (unchanged labels without one).
  const { termLabel, termOr } = useTermFor(user?.terminology);
  const access = (moduleKey: PermissionModuleKey, action: 'view' | 'create' | 'edit' | 'delete' | 'manage') =>
    hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey, action });
  const canView = access('projects', 'view');
  const canEdit = access('projects', 'edit');
  const canDelete = access('projects', 'delete');
  const canViewFinancials = access('projectFinancials', 'view');
  const { project, summary, isLoading, error, mutate } = useProject(!authLoading && canView ? id : null);
  const [formOpen, setFormOpen] = useState(false);
  // « Saisir le budget de coûts » opens the form on that field.
  const [formFocus, setFormFocus] = useState<string | undefined>(undefined);
  const { mutate: mutateKeys } = useSWRConfig();
  const refreshTasks = useRefreshTasks();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const { users: companyUsers } = useCompanyUsers(!authLoading && access('users', 'view'));
  const assignees = useTaskAssignees(!authLoading && !access('users', 'view') && access('tasks', 'view'));
  const decisionUsers = companyUsers ?? assignees ?? null;

  useEffect(() => {
    if (!authLoading && !canView) router.replace(getDefaultCrmLandingPath(user?.role, user?.modulePermissions, user?.featureFlags, user?.hiddenModules));
  }, [authLoading, canView, router, user?.featureFlags, user?.hiddenModules, user?.modulePermissions, user?.role]);

  // Construction tabs belong to building trades: licensed and not hidden by the company's industry.
  const constructionOn = showsConstruction(user);
  // Field-service trades (garage) keep the workshop tabs (materials, photos, history, messages) but not the site
  // billing ones (work items, progress, invoice schedule). Garages also get the additional work (amendments, signed by
  // the customer, requirements §8) and the quality control / restitution report (completion report, §14).
  const siteWorkOn = showsSiteWork(user);
  const garage = constructionOn && usesVehicles(user);
  const available: Record<ProjectTab, boolean> = {
    overview: true,
    // Garages: the vehicle reception report (automotive requirements §6).
    reception: garage,
    // Garages: the insurance claims of the repair order (§9).
    claims: garage && canAccessCrmPath('/claims', user?.role, user?.modulePermissions, user?.featureFlags),
    // M04/F4: work items exist only with the construction module (the API answers 403 otherwise).
    workItems: siteWorkOn,
    progress: siteWorkOn && access('progress', 'view'),
    // Site journal: same permission as the progress (daily site reports of building trades).
    journal: siteWorkOn && access('progress', 'view'),
    // Client spec 21 Dec 2026 §3.3: client progress reports, same permission as the progress.
    clientReports: siteWorkOn && access('progress', 'view'),
    amendments: (siteWorkOn || garage) && access('amendments', 'view'),
    billing: siteWorkOn && canViewFinancials,
    completion: (siteWorkOn || garage) && access('completion', 'view'),
    materials: constructionOn && access('materials', 'view'),
    photos: constructionOn && access('projectMedia', 'view'),
    history: constructionOn && access('projectMedia', 'view'),
    messages: constructionOn && access('projectChat', 'view'),
    tasks: access('tasks', 'view'),
    calendar: access('calendar', 'view'),
    documents: access('documents', 'view'),
    decisions: true,
    time: true,
    finance: canViewFinancials,
    links: true,
  };
  const tabs = PROJECT_TABS.filter((tab) => available[tab]);
  const requested = searchParams?.get('tab') as ProjectTab | null;
  const tab: ProjectTab = requested && tabs.includes(requested) ? requested : 'overview';

  const groups = projectTabGroups(tabs);
  const group = groups?.find((item) => item.tabs.includes(tab)) ?? null;
  const rowTabs = group ? group.tabs : tabs;
  const tabLabel = (value: ProjectTab) =>
    garage && GARAGE_TAB_LABELS[value]
      ? translate(locale, GARAGE_TAB_LABELS[value])
      : value === 'workItems'
      ? termOr(translate(locale, 'workItems.ui.tab'), 'workItem', { plural: true })
      : M06_TAB_LABELS[value]
        ? translate(locale, M06_TAB_LABELS[value])
        : value === 'tasks'
          ? termOr(t(`tabs.${value}`), 'task', { plural: true })
          : t(`tabs.${value}`);

  const setQueryParam = replaceQueryParam;
  // Client list 23 Dec 2026 §5: a project opened from the profitability report leads back to it.
  const fromProfitability = searchParams?.get('from') === 'profitability' && canViewFinancials;
  const openTaskId = searchParams?.get('task') ?? null;

  // Client spec 21 Dec 2026 §1.1 (G1): changing tab with unsaved changes in the current one asks first.
  const selectTab = (next: string) => navigationGuard.requestLeave(() => replaceQueryParam('tab', next === 'overview' ? null : next));

  const linkableTypes: LinkType[] = (
    [
      ['quote', 'quotes'],
      ['invoice', 'invoices'],
      ['expense', 'expenses'],
    ] as const
  )
    .filter(([, moduleKey]) => access(moduleKey, 'view'))
    .map(([type]) => type);

  async function remove() {
    if (!project) return;
    const result = await sendBusinessRequest(`/api/projects/${project._id}`, 'DELETE');
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('deleted'));
    router.push('/projects');
  }

  const title = project ? `${project.number} · ${project.name}` : termOr(translate(locale, 'projects.entityName'), 'project');
  // M04-D23: the "submitted quote" is the source quote itself (a link entry), never a priced PDF document.
  const sourceQuoteId = (project as { sourceQuoteId?: string | null } | null)?.sourceQuoteId ?? null;
  const sourceQuote: SubmittedQuote | null = sourceQuoteId
    ? (() => {
        const linked = summary?.links.quotes.find((quote) => String(quote._id) === String(sourceQuoteId));
        return { _id: String(sourceQuoteId), quoteNumber: typeof linked?.quoteNumber === 'string' ? linked.quoteNumber : null };
      })()
    : null;

  if (authLoading || (isLoading && !project)) {
    return (
      <CrmShell title={termOr(translate(locale, 'projects.entityName'), 'project')}>
        <div className="space-y-4">
          <Skeleton className="h-10 w-64" />
          <Skeleton className="h-72 w-full rounded-2xl" />
        </div>
      </CrmShell>
    );
  }
  if (!canView) return null;

  // Client report 18 Dec 2026 I4: ONE read-only flag for the whole page. A cancelled or closed ("clôturé") project is
  // consulted, not changed: every tab below receives this flag and hides its add / edit / order / delete / upload /
  // send buttons. Two narrower flags follow the server rule (lib/projects/status.ts): a closed project keeps its
  // completion report and reservations, and (garage) the invoice of the repair order; a cancelled one keeps neither.
  const readOnly = isProjectLockedFor(project?.status);
  const completionLocked = isProjectLockedFor(project?.status, 'reservation');
  const invoicingLocked = isProjectLockedFor(project?.status, 'finalInvoice');

  if (!project) {
    return (
      <CrmShell title={termOr(translate(locale, 'projects.entityName'), 'project')}>
        <div className="space-y-3">
          <Link href="/projects" className="inline-flex min-h-9 items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
            <ArrowLeftIcon className="size-4" aria-hidden />
            {termLabel(t('backToList'), 'project')}
          </Link>
          {error?.status === 404 ? <EmptyState message={translate(locale, 'projects.notFound')} /> : <ErrorMessage message={error?.message} />}
        </div>
      </CrmShell>
    );
  }

  return (
    <CrmShell title={title}>
      <div className="space-y-4">
        <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
          <div className="min-w-0 space-y-1">
            <Link href="/projects" className="inline-flex min-h-9 items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
              <ArrowLeftIcon className="size-4" aria-hidden />
              {termLabel(t('backToList'), 'project')}
            </Link>
            {fromProfitability ? (
              <Link href="/profitability" className="ml-4 inline-flex min-h-9 items-center gap-1 text-sm text-muted-foreground hover:text-foreground" data-testid="project-back-to-profitability">
                <ArrowLeftIcon className="size-4" aria-hidden />
                {translate(locale, 'profitability.ui.backToReport')}
              </Link>
            ) : null}
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-heading text-2xl font-bold tracking-tight break-words" data-testid="project-title">
                {project.name}
              </h1>
            </div>
            <p className="text-sm text-muted-foreground">
              <span className="font-mono">{project.number}</span>
              {project.client?.name ? ` · ${project.client.name}` : ''}
            </p>
            <ProjectStatusControl project={project} role={user?.role} canEdit={canEdit} onChanged={mutate} />
          </div>
          <div className="flex flex-wrap gap-2">
            {/* Garage: the repair order's quote / invoice, prefilled with its customer, vehicle and link. */}
            {usesVehicles(user) && access('quotes', 'create') && !readOnly ? (
              <Button type="button" variant="outline" asChild data-testid="project-new-quote">
                <Link href={`/quotes/new?${documentQuery(project)}`}>
                  <ReceiptTextIcon className="size-4" aria-hidden />
                  {translate(locale, 'vehicles.history.newQuote')}
                </Link>
              </Button>
            ) : null}
            {usesVehicles(user) && access('invoices', 'create') && !invoicingLocked ? (
              <Button type="button" variant="outline" asChild data-testid="project-new-invoice">
                <Link href={`/invoices/new?${documentQuery(project)}`}>
                  <FileTextIcon className="size-4" aria-hidden />
                  {translate(locale, 'vehicles.history.newInvoice')}
                </Link>
              </Button>
            ) : null}
            {canEdit && !readOnly ? (
              <Button type="button" variant="outline" onClick={() => {
                setFormFocus(undefined);
                setFormOpen(true);
              }} data-testid="project-edit">
                <PencilIcon className="size-4" aria-hidden />
                {t('edit')}
              </Button>
            ) : null}
            {canDelete && canDeleteProject(project.status) ? (
              <Button type="button" variant="outline" className="text-destructive" onClick={() => setConfirmDelete(true)} data-testid="project-delete">
                <Trash2Icon className="size-4" aria-hidden />
                {t('delete')}
              </Button>
            ) : null}
          </div>
        </div>

        {readOnly ? (
          <div
            role="status"
            data-testid="project-read-only-banner"
            data-status={project.status}
            className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200"
          >
            <LockIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
            <div className="min-w-0">
              <p className="font-semibold">{termLabel(translate(locale, `projects.readOnlyBanner.${project.status === 'cancelled' ? 'cancelledTitle' : 'completedTitle'}`), 'project')}</p>
              <p>{termLabel(translate(locale, `projects.readOnlyBanner.${project.status === 'cancelled' ? 'cancelledBody' : 'completedBody'}`), 'project')}</p>
            </div>
          </div>
        ) : null}

        {usesVehicles(user) && !readOnly ? (
          <RepairOrderNextStepHint
            projectId={project._id}
            status={project.status}
            step={project.workflowStep}
            issuedInvoices={(summary?.links.invoices ?? []).filter((row) => row.status !== 'draft' && row.invoiceKind !== 'credit_note').length}
            openTasks={summary?.counts.openTasks ?? 0}
            tasks={summary?.counts.tasks ?? 0}
            canEdit={canEdit}
            onChanged={mutate}
          />
        ) : null}

        <Tabs value={tab} onValueChange={selectTab} className="gap-4">
          <div className="sticky top-0 z-10 -mx-1 space-y-1.5 bg-background/95 px-1 py-1 backdrop-blur supports-backdrop-filter:bg-background/80">
            {groups ? (
              <nav aria-label={t('tabGroups.label')} className="flex flex-wrap gap-1 border-b">
                {groups.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    aria-current={item === group ? 'true' : undefined}
                    data-testid={`project-group-${item.key}`}
                    onClick={() => selectTab(item.tabs[0])}
                    className={cn(
                      '-mb-px min-h-10 border-b-2 px-3 text-sm font-medium transition-colors',
                      item === group ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'
                    )}
                  >
                    {t(`tabGroups.${item.key}`)}
                  </button>
                ))}
              </nav>
            ) : null}
            {rowTabs.length > 1 ? (
              <div className="overflow-x-auto overflow-y-hidden">
                <TabsList className="h-auto! w-max">
                  {rowTabs.map((value) => (
                    <TabsTrigger key={value} value={value} data-testid={`project-tab-${value}`} className="min-h-9 px-3">
                      {tabLabel(value)}
                    </TabsTrigger>
                  ))}
                </TabsList>
              </div>
            ) : null}
          </div>
          <TabsContent value="overview">
            <ProjectOverviewTab project={project} summary={summary} canViewFinancials={canViewFinancials} />
          </TabsContent>
          {available.workItems ? (
            <TabsContent value="workItems">
              <WorkItemsTab
                projectId={project._id}
                canEdit={canEdit && !readOnly}
                canAdd={canEdit && !sourceQuoteId && !readOnly}
                canSetPrices={canViewFinancials && access('projects', 'manage')}
              />
            </TabsContent>
          ) : null}
          {available.tasks ? (
            <TabsContent value="tasks">
              <TaskWorkspace
                projectId={project._id}
                userId={user?.id}
                canEdit={access('tasks', 'edit') && !readOnly}
                canCreate={access('tasks', 'create') && !readOnly}
                canViewProjects={false}
                canAssignOthers={access('tasks', 'manage') && !readOnly}
                createBlockedReason={readOnly && access('tasks', 'create') ? termLabel(translate(locale, project.status === 'cancelled' ? 'projects.readOnlyCancelled' : 'projects.readOnlyCompleted'), 'project') : undefined}
                onOpenTask={(taskId) => setQueryParam('task', taskId)}
                testScope="project-tasks"
              />
            </TabsContent>
          ) : null}
          {available.calendar ? (
            <TabsContent value="calendar">
              <CalendarWorkspace
                projectId={project._id}
                testScope="project-calendar"
                permissions={{
                  // Client report 17 Dec 2026 (I4, browser re-test): a cancelled project's agenda is read-only.
                  canCreate: access('calendar', 'create') && !readOnly,
                  canEdit: access('calendar', 'edit') && !readOnly,
                  canDelete: access('calendar', 'delete') && !readOnly,
                  canFilterUsers: false,
                  canViewUsers: access('users', 'view'),
                  canViewTasks: access('tasks', 'view'),
                  canViewClients: access('clients', 'view'),
                  canViewProjects: true,
                }}
              />
            </TabsContent>
          ) : null}
          {available.documents ? (
            <TabsContent value="documents" className="space-y-3">
              {sourceQuote && access('quotes', 'view') ? <SubmittedQuoteEntry quote={sourceQuote} /> : null}
              <DocumentsWorkspace
                projectId={project._id}
                testScope="project-documents"
                permissions={{
                  canCreate: access('documents', 'create') && !readOnly,
                  canEdit: access('documents', 'edit') && !readOnly,
                  canDelete: access('documents', 'delete') && !readOnly,
                  canViewProjects: true,
                  canViewClients: access('clients', 'view'),
                }}
              />
            </TabsContent>
          ) : null}
          {available.progress ? (
            <TabsContent value="progress">
              <ProjectProgressTab projectId={project._id} locked={readOnly} />
            </TabsContent>
          ) : null}
          {available.journal ? (
            <TabsContent value="journal">
              <ProjectJournalTab projectId={project._id} users={decisionUsers} locked={readOnly} />
            </TabsContent>
          ) : null}
          {available.clientReports ? (
            <TabsContent value="clientReports">
              <ProjectClientReportsTab projectId={project._id} projectName={[project.number, project.name].filter(Boolean).join(' — ')} locked={readOnly} />
            </TabsContent>
          ) : null}
          {available.amendments ? (
            <TabsContent value="amendments">
              <ProjectAmendmentsTab projectId={project._id} locked={readOnly} />
            </TabsContent>
          ) : null}
          {available.billing ? (
            <TabsContent value="billing">
              <ProjectBillingTab projectId={project._id} projectStatus={project.status} />
            </TabsContent>
          ) : null}
          {available.reception ? (
            <TabsContent value="reception">
              <ReceptionTab
                projectId={project._id}
                readOnly={readOnly}
                defaults={{
                  arrivalAt: project.repairOrder?.arrivalAt ?? null,
                  expectedPickupAt: project.repairOrder?.pickupAt ?? project.repairOrder?.expectedCompletionAt ?? null,
                  mileageKm: project.vehicleSnapshot?.mileageKm ?? null,
                }}
              />
            </TabsContent>
          ) : null}
          {available.claims ? (
            <TabsContent value="claims">
              <ClaimsList
                scope={{ projectId: project._id }}
                canCreate={access('projects', 'create') && !invoicingLocked}
                createDefaults={{ clientId: String(project.clientId), vehicleId: project.vehicleId ? String(project.vehicleId) : null, projectId: project._id }}
              />
            </TabsContent>
          ) : null}
          {available.completion ? (
            <TabsContent value="completion">
              <ProjectCompletionTab projectId={project._id} locked={completionLocked} />
            </TabsContent>
          ) : null}
          {available.materials ? (
            <TabsContent value="materials">
              <ProjectMaterialsTab projectId={project._id} locked={readOnly} projectLabel={`${project.number} ${project.name}`} />
            </TabsContent>
          ) : null}
          {available.photos ? (
            <TabsContent value="photos">
              <ProjectPhotosTab projectId={project._id} locked={readOnly} />
            </TabsContent>
          ) : null}
          {available.history ? (
            <TabsContent value="history">
              <ProjectHistoryTab projectId={project._id} />
            </TabsContent>
          ) : null}
          {available.messages ? (
            <TabsContent value="messages">
              <ProjectMessagesTab projectId={project._id} readOnly={readOnly} />
            </TabsContent>
          ) : null}
          <TabsContent value="decisions">
            <ProjectDecisionsTab projectId={project._id} canEdit={canEdit && !readOnly} canViewDocuments={available.documents} users={decisionUsers} />
          </TabsContent>
          <TabsContent value="time">
            <ProjectTimeTab projectId={project._id} canLog={canEdit && !readOnly} canManage={access('projects', 'manage')} users={decisionUsers} readOnlyReason={readOnly ? translate(locale, project.status === 'cancelled' ? 'projects.readOnlyCancelled' : 'projects.readOnlyCompleted') : null} />
          </TabsContent>
          {available.finance ? (
            <TabsContent value="finance">
              <ProjectFinanceTab projectId={project._id} cancelled={project.status === 'cancelled'} onEditBudget={canEdit && !readOnly ? () => {
                setFormFocus('project-form-budget-cost');
                setFormOpen(true);
              } : undefined} />
            </TabsContent>
          ) : null}
          <TabsContent value="links">
            <ProjectLinksTab project={project} summary={summary} canEdit={canEdit && !readOnly} linkableTypes={linkableTypes} onChanged={mutate} />
          </TabsContent>
        </Tabs>
      </div>

      {openTaskId ? (
        <TaskDetailPanel
          key={openTaskId}
          taskId={openTaskId}
          userId={user?.id}
          canEdit={access('tasks', 'edit') && !readOnly}
          canDelete={access('tasks', 'delete') && !readOnly}
          canManage={access('tasks', 'manage') && !readOnly}
          onClose={() => setQueryParam('task', null)}
          onChanged={async () => {
            await Promise.all([refreshTasks(), mutate()]);
          }}
        />
      ) : null}

      {formOpen ? (
        <ProjectForm open={formOpen} onOpenChange={setFormOpen} project={project} canViewFinancials={canViewFinancials} focusFieldId={formFocus} onSaved={async () => {
          // The margins and the cost budget come from their own request: they follow the saved project at once.
          await Promise.all([mutate(), mutateKeys(`/api/projects/${project._id}/profitability`)]);
        }} />
      ) : null}

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('deleteTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{t('deleteDescription')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={() => void remove()} data-testid="project-delete-confirm">
              {t('delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </CrmShell>
  );
}
