'use client';

import { useState } from 'react';

import { Loader2Icon, MoreHorizontalIcon } from 'lucide-react';
import { toast } from 'sonner';

import { projectStatusLabel, ProjectStatusBadge } from '@/components/projects/ProjectStatusBadge';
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
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { WorkflowStepControl } from '@/components/workflows/WorkflowStepControl';
import { apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { useProjectPath } from '@/hooks/useProjectPath';
import type { ProjectListItem, ProjectStatus } from '@/hooks/useProjects';
import { translate } from '@/lib/i18n/messages';
import { allowedProjectStatuses } from '@/lib/projects/status';

/**
 * Where the project is, once, in the header. A trade with project steps moves along its steps and only pauses, cancels,
 * resumes or reopens here; the others keep the status list.
 */
export function ProjectStatusControl({ project, role, canEdit, onChanged }: { project: ProjectListItem; role: string | undefined; canEdit: boolean; onChanged: () => Promise<void> }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `projects.ui.${key}`, vars);
  const path = useProjectPath();
  const [pending, setPending] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const targets = canEdit ? allowedProjectStatuses(project.status, role) : [];

  async function changeStatus(to: ProjectStatus) {
    setPending(true);
    const result = await sendBusinessRequest(`/api/projects/${project._id}/status`, 'POST', { to });
    setPending(false);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('statusChanged', { status: projectStatusLabel(locale, to) }));
    await onChanged();
  }

  function choose(to: ProjectStatus) {
    if (to === 'cancelled') setConfirmCancel(true);
    else void changeStatus(to);
  }

  const cancelDialog = (
    <AlertDialog open={confirmCancel} onOpenChange={setConfirmCancel}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('cancelProjectTitle')}</AlertDialogTitle>
          <AlertDialogDescription>{t('cancelProjectDescription')}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('cancelProjectKeep')}</AlertDialogCancel>
          <AlertDialogAction onClick={() => void changeStatus('cancelled')} data-testid="project-cancel-confirm">
            {t('cancelProject')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );

  if (!path) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <ProjectStatusBadge status={project.status} />
        {targets.length > 0 ? (
          <select
            aria-label={t('changeStatus')}
            data-testid="project-status-select"
            className="h-9 rounded-lg border border-input bg-background px-2 text-sm"
            value=""
            disabled={pending}
            onChange={(event) => {
              if (event.target.value) choose(event.target.value as ProjectStatus);
            }}
          >
            <option value="">{t('changeStatus')}…</option>
            {targets.map((to) => (
              <option key={to} value={to}>
                {projectStatusLabel(locale, to)}
              </option>
            ))}
          </select>
        ) : null}
        {pending ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
        {cancelDialog}
      </div>
    );
  }

  // With steps: "in progress" is only offered to resume a paused project or to reopen a finished one.
  const resumable = project.status === 'on_hold' || project.status === 'completed';
  const side = targets.filter((to) => to === 'on_hold' || to === 'cancelled' || (to === 'in_progress' && resumable));
  const sideLabel = (to: ProjectStatus) =>
    to === 'on_hold' ? t('pauseProject') : to === 'cancelled' ? t('cancelProject') : project.status === 'completed' ? t('reopenProject') : t('resumeProject');

  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="project-path">
      {project.status === 'on_hold' || project.status === 'cancelled' ? <ProjectStatusBadge status={project.status} /> : null}
      {project.status !== 'cancelled' ? (
        <WorkflowStepControl
          entity="project"
          recordId={project._id}
          workflowStep={path.stepOf(project)}
          locale={locale}
          onChanged={onChanged}
          label={t('colStep')}
          className="border-0 bg-transparent px-0"
        />
      ) : null}
      {side.length > 0 ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="ghost" size="sm" className="h-8 px-2" disabled={pending} aria-label={t('sideStates')} data-testid="project-side-menu">
              {pending ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <MoreHorizontalIcon className="size-4" aria-hidden />}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {side.map((to) => (
              <DropdownMenuItem key={to} data-testid={`project-side-${to}`} className={to === 'cancelled' ? 'text-destructive' : undefined} onSelect={() => choose(to)}>
                {sideLabel(to)}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      {cancelDialog}
    </div>
  );
}
