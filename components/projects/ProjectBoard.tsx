'use client';

import Link from 'next/link';

import { StatusBoard } from '@/components/business/StatusBoard';
import { UserAvatarStack } from '@/components/business/UserAvatarStack';
import { PROJECT_STATUS_STYLES, projectStatusLabel } from '@/components/projects/ProjectStatusBadge';
import { useLocale } from '@/components/providers/locale-provider';
import type { ProjectListItem, ProjectStatus } from '@/hooks/useProjects';
import { translate } from '@/lib/i18n/messages';
import { allowedProjectStatuses, PROJECT_STATUSES } from '@/lib/projects/status';

/**
 * M03/F2: projects by status (StatusBoard). Only allowedProjectStatuses(role) are offered in the "Move to" menu;
 * a drop on another column is checked by the caller (onMove) and refused with a toast.
 */
export function ProjectBoard({
  projects,
  role,
  canEdit,
  onMove,
}: {
  projects: ProjectListItem[];
  role: string | undefined;
  canEdit: boolean;
  onMove: (project: ProjectListItem, to: ProjectStatus) => void;
}) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `projects.ui.${key}`, vars);
  return (
    <StatusBoard
      items={projects}
      statuses={PROJECT_STATUSES}
      statusLabel={(status) => projectStatusLabel(locale, status as ProjectStatus)}
      statusTone={(status) => PROJECT_STATUS_STYLES[status as ProjectStatus]}
      itemLabel={(project) => `${project.number} ${project.name}`}
      itemKey={(project) => project.number}
      allowedTargets={(project) => allowedProjectStatuses(project.status, role)}
      canEdit={canEdit}
      testId="project"
      texts={{
        board: t('board'),
        hint: t('boardHint'),
        moveTo: t('moveTo'),
        emptyColumn: t('emptyColumn'),
        columnLabel: (status, count) => t('columnLabel', { status, count }),
      }}
      onMove={(project, to) => onMove(project, to as ProjectStatus)}
      renderCard={(project) => (
        <>
          <Link href={`/projects/${project._id}`} className="block truncate text-sm font-semibold hover:text-primary">
            {project.name}
          </Link>
          <p className="truncate text-xs text-muted-foreground">
            {project.number}
            {project.client?.name ? ` · ${project.client.name}` : ''}
          </p>
          <UserAvatarStack people={project.team ?? []} max={3} label={t('colTeam')} />
        </>
      )}
    />
  );
}
