'use client';

import Link from 'next/link';
import { useState } from 'react';
import useSWR from 'swr';

import { BellIcon, CalendarOffIcon, ChevronDownIcon, ClipboardCheckIcon, ClockIcon, Loader2Icon, MapPinIcon, PhoneIcon, WifiOffIcon } from 'lucide-react';
import { toast } from 'sonner';

import { ChecklistSheet } from '@/components/field/checklist-sheet';
import { FieldMediaActions, useCanCreateProjectMedia } from '@/components/field/m06-field-media-actions';
import { FieldReportExtraWork, useCanReportExtraWork } from '@/components/field/m07-field-report-extra';
import { LoadingSlipButtons } from '@/components/loading-slips/LoadingSlipsPanel';
import { AwaitingDeliveries } from '@/components/purchasing/AwaitingDeliveries';
import { GoodsReceiptButton } from '@/components/purchasing/GoodsReceiptButton';
import { useAuthMe } from '@/hooks/useAuthMe';
import { materialsUiAccess } from '@/lib/materials/ui-access';
import { formatPlanningDay } from '@/components/planning/planning-shared';
import { ClockCard } from '@/components/hr/HrTime';
import { InstallPrompt } from '@/components/pwa/install-prompt';
import { PushEnableCard } from '@/components/pwa/push-enable';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import EmptyState from '@/components/ui/EmptyState';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Skeleton } from '@/components/ui/skeleton';
import { apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { fetchJson } from '@/hooks/useCustomFields';
import { useMyWorkToday } from '@/hooks/useMyWork';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { zonedTime } from '@/lib/calendar/view';
import { getActivityHeadline, translate } from '@/lib/i18n/messages';
import type { MyWorkAssignment, MyWorkChecklist } from '@/lib/me/work';
import { greetingKey, mapsSearchUrl, telHref } from '@/lib/pwa/client';
import { canAccessCrmPath } from '@/lib/route-access';

export type FieldPermissions = { canCreateChecklist: boolean; canViewTasks: boolean; canRequestAbsence: boolean };

type ActivityItem = { _id: string; action: string; entityName?: string | null; metadata?: Record<string, unknown> | null; createdAt?: string };

function AssignmentCard({
  assignment,
  checklist,
  online,
  canCreateChecklist,
  canCreateMedia,
  canReportExtraWork = false,
  canLoadMaterials = false,
  today,
  onOpenChecklist,
}: {
  assignment: MyWorkAssignment;
  checklist: MyWorkChecklist | null;
  online: boolean;
  canCreateChecklist: boolean;
  /** M06/F3: "Take photo" / "Report a problem" (projectMedia:create + construction). */
  canCreateMedia: boolean;
  /** M07/F2: "Report extra work" (amendments:create + construction). */
  canReportExtraWork?: boolean;
  canLoadMaterials?: boolean;
  today: string;
  onOpenChecklist: (checklistId: string) => void;
}) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `field.ui.${key}`, vars);
  const [instructionsOpen, setInstructionsOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const project = assignment.project;
  const address = project?.siteAddress.label ?? '';
  const maps = mapsSearchUrl(address);
  const supervisorPhone = telHref(project?.supervisor?.phone);

  async function startChecklist() {
    if (!project) return;
    setCreating(true);
    const result = await sendBusinessRequest<{ item: { _id: string } }>(`/api/projects/${project._id}/checklists`, 'POST', { date: today });
    setCreating(false);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    onOpenChecklist(result.data.item._id);
  }

  return (
    <li className="space-y-3 rounded-2xl border bg-card p-4 shadow-sm" data-testid={`field-today-${assignment._id}`}>
      <div>
        <p className="text-base font-semibold">{project ? `${project.number} ${project.name}` : t('unknownSite')}</p>
        <p className="text-xs text-muted-foreground">{translate(locale, `planning.ui.roles.${assignment.role === 'supervisor' ? 'supervisor' : 'worker'}`)}</p>
      </div>
      {/* dl > div > dt + dd only (axe definition-list / dlitem): the clock icon sits inside the <dt>. */}
      <dl className="grid grid-cols-2 gap-2 text-sm">
        <div>
          <dt className="flex items-center gap-2 text-xs text-muted-foreground">
            <ClockIcon className="size-4 shrink-0 text-foreground" aria-hidden />
            {t('start')}
          </dt>
          <dd className="pl-6 font-semibold tabular-nums">{assignment.startTime ?? t('notSet')}</dd>
        </div>
        <div>
          <dt className="flex items-center gap-2 text-xs text-muted-foreground">
            <ClockIcon className="size-4 shrink-0 text-foreground" aria-hidden />
            {t('departure')}
          </dt>
          <dd className="pl-6 font-semibold tabular-nums">{assignment.departureTime ?? t('notSet')}</dd>
        </div>
      </dl>
      {address ? (
        maps ? (
          <a href={maps} target="_blank" rel="noopener noreferrer" className="flex min-h-11 items-center gap-2 text-sm underline underline-offset-2" data-testid={`field-maps-${assignment._id}`}>
            <MapPinIcon className="size-4 shrink-0" aria-hidden />
            <span>{address}</span>
            <span className="sr-only">{t('openMaps')}</span>
          </a>
        ) : null
      ) : (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <MapPinIcon className="size-4 shrink-0" aria-hidden />
          {t('noAddress')}
        </p>
      )}
      {project?.supervisor ? (
        <div className="flex items-center justify-between gap-2 text-sm">
          <span className="min-w-0 truncate">{t('supervisor', { name: project.supervisor.name })}</span>
          {supervisorPhone ? (
            <Button asChild variant="outline" className="min-h-11 shrink-0">
              <a href={supervisorPhone} data-testid={`field-call-${assignment._id}`}>
                <PhoneIcon className="size-4" aria-hidden />
                {t('call')}
              </a>
            </Button>
          ) : null}
        </div>
      ) : null}
      {assignment.instructions ? (
        <div className="rounded-xl bg-muted/40">
          <button
            type="button"
            className="flex min-h-11 w-full items-center justify-between px-3 text-sm font-medium"
            aria-expanded={instructionsOpen}
            aria-controls={`field-instructions-${assignment._id}`}
            onClick={() => setInstructionsOpen((value) => !value)}
          >
            {t('instructions')}
            <ChevronDownIcon className={instructionsOpen ? 'size-4 rotate-180 transition' : 'size-4 transition'} aria-hidden />
          </button>
          {instructionsOpen ? (
            <p id={`field-instructions-${assignment._id}`} className="px-3 pb-3 text-sm whitespace-pre-line">
              {assignment.instructions}
            </p>
          ) : null}
        </div>
      ) : null}
      {checklist ? (
        <Button type="button" variant={checklist.status === 'completed' ? 'outline' : 'default'} className="min-h-12 w-full justify-between" onClick={() => onOpenChecklist(checklist._id)} data-testid={`field-checklist-open-${checklist._id}`}>
          <span className="flex items-center gap-2">
            <ClipboardCheckIcon className="size-4" aria-hidden />
            {checklist.status === 'completed' ? t('checklistDone') : t('checklistLabel')}
          </span>
          <span className="tabular-nums">{t('checklistProgress', { confirmed: checklist.progress.confirmed, total: checklist.progress.itemCount })}</span>
        </Button>
      ) : canCreateChecklist && project ? (
        <Button type="button" variant="outline" className="min-h-12 w-full" disabled={!online || creating} onClick={() => void startChecklist()} data-testid={`field-checklist-start-${assignment._id}`}>
          {creating ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <ClipboardCheckIcon className="size-4" aria-hidden />}
          {t('startChecklist')}
        </Button>
      ) : null}
      {canCreateMedia && project ? <FieldMediaActions projectId={project._id} projectLabel={`${project.number} ${project.name}`} online={online} /> : null}
      {canReportExtraWork && project ? <FieldReportExtraWork projectId={project._id} projectLabel={`${project.number} ${project.name}`} online={online} /> : null}
      {/* Client spec 21 Dec 2026 §3.5: « Bon de chargement » / « Retour au dépôt » from the phone. */}
      {canLoadMaterials && project ? <LoadingSlipButtons projectId={project._id} projectLabel={`${project.number} ${project.name}`} disabled={!online} /> : null}
      {canLoadMaterials && project ? <GoodsReceiptButton projectId={project._id} disabled={!online} /> : null}
    </li>
  );
}

/**
 * M05/F3: /field, the mobile home of supervisors and technicians (PWA start screen). Today's assignments with the
 * site address (maps), times, supervisor call button, instructions and the checklist; my tasks, my absences, unread
 * notifications; the install and "enable notifications" cards. Offline: a banner and every mutation disabled.
 */
export function FieldWorkspace({ userName, permissions }: { userName: string; permissions: FieldPermissions }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `field.ui.${key}`, vars);
  const online = useOnlineStatus();
  const { work, isLoading, error, mutate } = useMyWorkToday();
  const [checklistId, setChecklistId] = useState<string | null>(null);
  const canCreateMedia = useCanCreateProjectMedia();
  const canReportExtraWork = useCanReportExtraWork();
  const { user: me } = useAuthMe();
  const canLoadMaterials = materialsUiAccess(me).canConsume;
  const { data: activity } = useSWR<{ success: boolean; data?: ActivityItem[]; unreadCount?: number }>('/api/activity?sortBy=createdAt&sortOrder=desc&limit=5&isRead=false', fetchJson, {
    revalidateOnFocus: true,
  });
  const firstName = userName.split(' ')[0] ?? userName;
  const [greeting] = useState(() => greetingKey(zonedTime(new Date())));

  const checklistFor = (assignment: MyWorkAssignment) => work?.checklists.find((row) => row.projectId === assignment.project?._id) ?? null;

  return (
    <div className="mx-auto w-full max-w-2xl space-y-4" data-testid="field-workspace">
      <header className="space-y-1">
        <h1 className="font-heading text-2xl font-bold tracking-tight">{t(`greeting.${greeting}`, { name: firstName })}</h1>
        <p className="text-sm text-muted-foreground first-letter:uppercase" data-testid="field-date">
          {work ? formatPlanningDay(locale, work.today, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : ' '}
        </p>
      </header>

      {!online ? (
        <div className="flex items-center gap-2 rounded-xl border border-amber-700 bg-amber-50 p-3 text-sm font-medium text-amber-900 dark:bg-amber-950 dark:text-amber-100" role="status" data-testid="field-offline">
          <WifiOffIcon className="size-4 shrink-0" aria-hidden />
          {t('offline')}
        </div>
      ) : null}

      {/* Human resources (29 Dec 2026): clock in and out, once an employee file is linked to the account. */}
      {me?.hasEmployeeFile ? <ClockCard locale={locale} canPickProject={canAccessCrmPath('/projects', me.role, me.modulePermissions, me.featureFlags)} /> : null}

      <InstallPrompt />
      <PushEnableCard />

      <section className="space-y-2" aria-labelledby="field-today-title">
        <h2 id="field-today-title" className="text-lg font-semibold">
          {t('today')}
        </h2>
        {error ? (
          <div className="space-y-2">
            <ErrorMessage message={t('loadFailed')} />
            <Button type="button" variant="outline" size="sm" className="min-h-11" onClick={() => void mutate()}>
              {t('retry')}
            </Button>
          </div>
        ) : isLoading && !work ? (
          <div className="space-y-2" role="status" aria-busy="true" aria-label={t('loading')}>
            <Skeleton className="h-48 w-full rounded-2xl" />
          </div>
        ) : !work || work.assignments.length === 0 ? (
          <EmptyState message={t('nothingToday')} />
        ) : (
          <ul className="space-y-3">
            {work.assignments.map((assignment) => (
              <AssignmentCard
                key={assignment._id}
                assignment={assignment}
                checklist={checklistFor(assignment)}
                online={online}
                canCreateChecklist={permissions.canCreateChecklist}
                canCreateMedia={canCreateMedia && work.construction}
                canReportExtraWork={canReportExtraWork && work.construction}
                canLoadMaterials={canLoadMaterials && work.construction}
                today={work.today}
                onOpenChecklist={setChecklistId}
              />
            ))}
          </ul>
        )}
      </section>

      {/* Client report 27 Dec 2026 UX-22: a delivery can also arrive on a site without an assignment today. */}
      <AwaitingDeliveries disabled={!online} />

      {permissions.canViewTasks && work ? (
        <section className="space-y-2" aria-labelledby="field-tasks-title" data-testid="field-tasks">
          <h2 id="field-tasks-title" className="text-lg font-semibold">
            {t('tasks', { count: work.tasks.length })}
          </h2>
          {work.tasks.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('noTasks')}</p>
          ) : (
            <ul className="divide-y rounded-2xl border bg-card">
              {work.tasks.slice(0, 10).map((task) => (
                <li key={task._id}>
                  <Link href={`/tasks?task=${encodeURIComponent(task._id)}`} className="flex min-h-12 items-center justify-between gap-2 px-3 py-2 text-sm hover:bg-muted/40">
                    <span className="min-w-0 truncate font-medium">{task.title}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {[task.projectNumber, task.dueDate ? formatPlanningDay(locale, task.dueDate.slice(0, 10), { day: 'numeric', month: 'short' }) : null].filter(Boolean).join(' · ')}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}

      {permissions.canRequestAbsence ? (
        <section className="flex items-center justify-between gap-3 rounded-2xl border bg-card p-3" aria-labelledby="field-absences-title" data-testid="field-absences">
          <div className="flex min-w-0 items-center gap-2">
            <CalendarOffIcon className="size-5 shrink-0" aria-hidden />
            <div className="min-w-0">
              <h2 id="field-absences-title" className="text-sm font-semibold">
                {t('absences')}
              </h2>
              <p className="text-xs text-muted-foreground">{t('pendingAbsences', { count: work?.absences.length ?? 0 })}</p>
            </div>
          </div>
          <Button asChild variant="outline" className="min-h-11 shrink-0">
            <Link href="/team/absences" data-testid="field-absences-link">
              {t('openAbsences')}
            </Link>
          </Button>
        </section>
      ) : null}

      <section className="space-y-2" aria-labelledby="field-notifications-title" data-testid="field-notifications">
        <h2 id="field-notifications-title" className="flex items-center gap-2 text-lg font-semibold">
          <BellIcon className="size-5" aria-hidden />
          {t('notifications', { count: activity?.unreadCount ?? work?.unreadNotifications ?? 0 })}
        </h2>
        {(activity?.data ?? []).length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('noNotifications')}</p>
        ) : (
          <ul className="divide-y rounded-2xl border bg-card">
            {(activity?.data ?? []).map((item) => (
              <li key={item._id} className="px-3 py-2 text-sm" data-testid={`field-notification-${item._id}`}>
                <p className="font-medium">{getActivityHeadline(locale, item.action, item.metadata)}</p>
                {item.entityName ? <p className="text-xs text-muted-foreground">{item.entityName}</p> : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      {checklistId ? (
        <ChecklistSheet
          checklistId={checklistId}
          open
          online={online}
          onOpenChange={(open) => {
            if (!open) setChecklistId(null);
          }}
          onChanged={() => void mutate()}
        />
      ) : null}
    </div>
  );
}
