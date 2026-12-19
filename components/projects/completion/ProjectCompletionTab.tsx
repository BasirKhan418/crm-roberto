'use client';

import { useRef, useState } from 'react';

import { FileDownIcon, FilePlus2Icon, Loader2Icon, PenLineIcon, SendIcon } from 'lucide-react';
import { toast } from 'sonner';

import { useLocale } from '@/components/providers/locale-provider';
import { CompletionDraftEditor } from '@/components/projects/completion/CompletionDraftEditor';
import { CompletionReportView } from '@/components/projects/completion/CompletionReportView';
import { CompletionSendRemoteDialog } from '@/components/projects/completion/CompletionSendRemoteDialog';
import { CompletionSignOnsite } from '@/components/projects/completion/CompletionSignOnsite';
import { CompletionGarageContext, CompletionStatusBadge, useCompletionT, formatCompletionDay } from '@/components/projects/completion/completion-shared';
import { Button } from '@/components/ui/button';
import EmptyState from '@/components/ui/EmptyState';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Skeleton } from '@/components/ui/skeleton';
import { apiMessageText } from '@/hooks/business-query';
import { useAuthMe } from '@/hooks/useAuthMe';
import { usesVehicles } from '@/lib/industry/modules';
import { completionApi, useCompletionPhotoGroups, useCompletionReports, type CompletionReport } from '@/hooks/useCompletionReports';
import { useProject } from '@/hooks/useProject';
import { normalizeRole } from '@/lib/permissions';
import { hasModuleActionAccess } from '@/lib/route-access';
import { cn } from '@/lib/utils';

/** Field staff roles (lib/projects/access.ts FIELD_STAFF_ROLES; that file is server-only). */
const FIELD_STAFF = new Set(['technician', 'standard_user']);

/**
 * M07/F4: project "Completion" tab (procès-verbal de réception).
 *  - versions list (newest first) and the selected version;
 *  - draft + completion:edit → editor (date, summary, read-only work snapshot with refresh, accepted amendments, photos
 *    Before / During / After ≤ 60, reservations, customer comments);
 *  - other states → read-only view; signed → PDF download, reservations resolvable by a manager;
 *  - actions on the LATEST version only (the API answers latestOnly otherwise): sign on site (completion:edit AND
 *    manager or the project's field team, as lib/construction/completion-http.ts canSignOnsite decides), send for remote
 *    signature (completion:manage), new version (completion:manage; sent / refused / signed).
 */
/** `locked` (client report 18 Dec 2026 I4): a cancelled project — the reports stay readable, nothing is created, sent, signed or lifted. */
export function ProjectCompletionTab({ projectId, locked = false }: { projectId: string; locked?: boolean }) {
  const { user } = useAuthMe();
  return (
    <CompletionGarageContext.Provider value={usesVehicles(user)}>
      <CompletionTabContent projectId={projectId} locked={locked} />
    </CompletionGarageContext.Provider>
  );
}

function CompletionTabContent({ projectId, locked }: { projectId: string; locked: boolean }) {
  const { locale } = useLocale();
  const t = useCompletionT(locale);
  const { user } = useAuthMe();
  const access = (action: 'create' | 'edit' | 'manage') => !locked && hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey: 'completion', action });
  const canCreate = access('create');
  const canEdit = access('edit');
  const canManage = access('manage');
  const { project, mutate: mutateProject } = useProject(projectId);
  const onTeam = Boolean(user?.id && project && (project.supervisorId === user.id || (project.teamUserIds ?? []).includes(user.id)));
  const canSignOnsite = canEdit && (canManage || FIELD_STAFF.has(normalizeRole(user?.role)) || onTeam);

  const { reports, clientEmail, isLoading, error, mutate } = useCompletionReports(projectId);
  const groups = useCompletionPhotoGroups(reports && reports.length > 0 ? projectId : null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState<'create' | 'version' | null>(null);
  const [dialog, setDialog] = useState<'onsite' | 'send' | null>(null);
  // The dialogs unmount on close: the button that opened one gets the focus back explicitly.
  const openerRef = useRef<HTMLButtonElement | null>(null);
  const openDialog = (kind: 'onsite' | 'send', opener: HTMLButtonElement) => {
    openerRef.current = opener;
    setDialog(kind);
  };
  const closeDialog = () => {
    setDialog(null);
    const opener = openerRef.current;
    openerRef.current = null;
    window.setTimeout(() => {
      if (opener?.isConnected && !opener.disabled) opener.focus();
    }, 0);
  };

  const list = reports ?? [];
  const latest = list[0] ?? null;
  const selected: CompletionReport | null = list.find((report) => report._id === selectedId) ?? latest;
  const isLatest = Boolean(selected && latest && selected._id === latest._id);

  async function create() {
    setBusy('create');
    const result = await completionApi.create(projectId);
    setBusy(null);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('created'));
    setSelectedId(result.data.item._id);
    await mutate();
  }

  async function newVersion(report: CompletionReport) {
    setBusy('version');
    const result = await completionApi.newVersion(projectId, report._id);
    setBusy(null);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('versionCreated', { version: result.data.item.version }));
    setSelectedId(result.data.item._id);
    setDirty(false);
    await mutate();
  }

  if (error && !reports) {
    return (
      <div className="space-y-2" data-testid="project-completion-tab">
        <ErrorMessage message={t('loadFailed')} />
        <Button type="button" variant="outline" size="sm" className="min-h-11" onClick={() => void mutate()} data-testid="completion-retry">
          {t('retry')}
        </Button>
      </div>
    );
  }
  if (isLoading && !reports) {
    return (
      <div className="space-y-3" role="status" aria-label={t('loading')} data-testid="project-completion-tab">
        <Skeleton className="h-10 w-48" />
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-24 w-full" />
      </div>
    );
  }
  if (!selected) {
    return (
      <div className="space-y-3" data-testid="project-completion-tab" data-project-id={projectId}>
        <EmptyState message={t('empty')} />
        {canCreate ? (
          <div className="flex justify-center">
            <Button type="button" className="min-h-12 md:min-h-9" disabled={busy !== null} onClick={() => void create()} data-testid="completion-create">
              {busy === 'create' ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <FilePlus2Icon className="size-4" aria-hidden />}
              {t('create')}
            </Button>
          </div>
        ) : null}
      </div>
    );
  }

  const status = selected.status;
  const showEditor = status === 'draft' && canEdit;
  const canSignThis = isLatest && canSignOnsite && (status === 'draft' || status === 'sent');
  const canSendThis = isLatest && canManage && (status === 'draft' || status === 'sent');
  const canVersionThis = isLatest && canManage && (status === 'sent' || status === 'refused' || status === 'signed');
  const blockedByChanges = showEditor && dirty;

  return (
    <div className="grid gap-4 lg:grid-cols-[14rem_1fr]" data-testid="project-completion-tab" data-project-id={projectId}>
      <nav aria-label={t('versions.title')} className="min-w-0">
        <h2 className="mb-2 text-sm font-semibold">{t('versions.title')}</h2>
        <ul className="flex gap-2 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible" data-testid="completion-versions">
          {list.map((report) => {
            const active = report._id === selected._id;
            return (
              <li key={report._id} className="shrink-0">
                <button
                  type="button"
                  aria-current={active ? 'true' : undefined}
                  onClick={() => {
                    setSelectedId(report._id);
                    setDirty(false);
                  }}
                  className={cn(
                    'flex min-h-11 w-full flex-col items-start gap-1 rounded-md border px-3 py-2 text-left text-sm focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none',
                    active ? 'border-2 border-primary' : 'hover:bg-muted'
                  )}
                  data-testid={`completion-version-${report.version}`}
                >
                  <span className="font-medium">{t('versions.label', { version: report.version })}</span>
                  <CompletionStatusBadge status={report.status} locale={locale} />
                  <span className="text-xs">{formatCompletionDay(locale, report.completionDate)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </nav>

      <section aria-labelledby="completion-selected-heading" className="min-w-0 space-y-4" data-testid="completion-selected" data-report-id={selected._id} data-status={status}>
        <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
          <div className="space-y-1">
            <h2 id="completion-selected-heading" className="flex flex-wrap items-center gap-2 text-lg font-semibold">
              {t('versions.heading', { version: selected.version })}
              <CompletionStatusBadge status={status} locale={locale} />
            </h2>
            {!isLatest ? <p className="text-xs text-muted-foreground">{t('versions.olderReadOnly')}</p> : null}
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap md:justify-end">
            {status === 'signed' && selected.pdfUrl ? (
              <Button asChild variant="outline" className="min-h-11 md:min-h-9">
                <a href={selected.pdfUrl} target="_blank" rel="noopener noreferrer" data-testid="completion-pdf">
                  <FileDownIcon className="size-4" aria-hidden />
                  {t('pdf.download')}
                </a>
              </Button>
            ) : null}
            {canSignThis ? (
              <Button type="button" className="min-h-12 md:min-h-9" disabled={blockedByChanges} onClick={(event) => openDialog('onsite', event.currentTarget)} data-testid="completion-sign-onsite">
                <PenLineIcon className="size-4" aria-hidden />
                {t('actions.signOnsite')}
              </Button>
            ) : null}
            {canSendThis ? (
              <Button type="button" variant="outline" className="min-h-11 md:min-h-9" disabled={blockedByChanges} onClick={(event) => openDialog('send', event.currentTarget)} data-testid="completion-send-remote">
                <SendIcon className="size-4" aria-hidden />
                {status === 'sent' ? t('actions.resend') : t('actions.sendRemote')}
              </Button>
            ) : null}
            {canVersionThis ? (
              <Button type="button" variant="outline" className="min-h-11 md:min-h-9" disabled={busy !== null} onClick={() => void newVersion(selected)} data-testid="completion-new-version">
                {busy === 'version' ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <FilePlus2Icon className="size-4" aria-hidden />}
                {t('actions.newVersion')}
              </Button>
            ) : null}
          </div>
        </div>
        {blockedByChanges ? (
          <p className="text-sm text-amber-800 dark:text-amber-300" role="status" data-testid="completion-unsaved">
            {t('unsavedHint')}
          </p>
        ) : null}

        {showEditor ? (
          <CompletionDraftEditor key={`${selected._id}-${selected.updatedAt}`} projectId={projectId} report={selected} groups={groups} locale={locale} onSaved={() => mutate()} onDirtyChange={setDirty} />
        ) : (
          <CompletionReportView projectId={projectId} report={selected} groups={groups} locale={locale} canResolve={canManage} onChanged={() => mutate()} />
        )}
      </section>

      {/* Garage browser re-test 19 Dec 2026 (step 8): signing moves the order to « Restitué »; the header step is reloaded. */}
      {dialog === 'onsite' ? (
        <CompletionSignOnsite open onOpenChange={(open) => (open ? setDialog('onsite') : closeDialog())} projectId={projectId} report={selected} locale={locale} defaultSignerName={project?.client?.name ?? null} defaultSignerEmail={clientEmail} onSigned={() => Promise.all([mutate(), mutateProject()])} />
      ) : null}
      {dialog === 'send' ? (
        <CompletionSendRemoteDialog open onOpenChange={(open) => (open ? setDialog('send') : closeDialog())} projectId={projectId} report={selected} locale={locale} onSent={() => mutate()} />
      ) : null}
    </div>
  );
}
