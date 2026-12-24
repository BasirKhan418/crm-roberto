'use client';

import Link from 'next/link';

import { CalendarIcon, MapPinIcon } from 'lucide-react';

import { MoneyOrHidden } from '@/components/business/MoneyOrHidden';
import { StatusBoard } from '@/components/business/StatusBoard';
import { UserAvatarStack } from '@/components/business/UserAvatarStack';
import { ProjectProgressBar } from '@/components/projects/ProjectProgressBar';
import { PROJECT_STATUS_STYLES, projectStatusLabel } from '@/components/projects/ProjectStatusBadge';
import { stepColorClasses } from '@/components/workflows/workflow-ui';
import { useLocale } from '@/components/providers/locale-provider';
import { SIDE_STATES, sideId, useProjectPath, type SideState } from '@/hooks/useProjectPath';
import type { ProjectListItem, ProjectStatus } from '@/hooks/useProjects';
import { formatDay } from '@/lib/business-center/format';
import { translate } from '@/lib/i18n/messages';
import { allowedProjectStatuses, PROJECT_STATUSES } from '@/lib/projects/status';

/**
 * M03/F2: the projects as a board. A trade with project steps has one column per step (plus "on hold" / "cancelled" when
 * some project is there); the other trades have one per status. Only the moves this person may make are offered in the
 * "Move to" menu; a drop on another column is checked by the caller (onMove) and refused with a toast.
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
  /** `to` is a step, or "side:on_hold" / "side:cancelled", in a trade with project steps; a status otherwise. */
  onMove: (project: ProjectListItem, to: string) => void;
}) {
  const { locale } = useLocale();
  const path = useProjectPath();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `projects.ui.${key}`, vars);

  const sideOf = (id: string): SideState | null => SIDE_STATES.find((state) => sideId(state) === id) ?? null;
  const items = path ? projects.map((project) => ({ ...project, status: path.placeOf(project), project })) : projects.map((project) => ({ ...project, status: project.status as string, project }));
  const columns = path ? [...path.steps.map((step) => step.key), ...SIDE_STATES.map(sideId).filter((id) => items.some((item) => item.status === id))] : [...PROJECT_STATUSES];

  return (
    <StatusBoard
      items={items}
      statuses={columns}
      statusLabel={(id) => {
        const side = sideOf(id);
        return side ? projectStatusLabel(locale, side) : (path?.label(locale, id) ?? projectStatusLabel(locale, id as ProjectStatus));
      }}
      statusTone={(id) => {
        const side = sideOf(id);
        if (path && !side) return stepColorClasses(path.color(id)).badge;
        return PROJECT_STATUS_STYLES[(side ?? id) as ProjectStatus];
      }}
      itemLabel={(item) => `${item.number} ${item.name}`}
      itemKey={(item) => item.number}
      allowedTargets={(item) => (path ? path.targets(item.project) : allowedProjectStatuses(item.project.status, role))}
      canEdit={canEdit}
      testId="project"
      texts={{
        board: t('board'),
        hint: t('boardHint'),
        moveTo: t('moveTo'),
        emptyColumn: t('emptyColumn'),
        columnLabel: (status, count) => t('columnLabel', { status, count }),
      }}
      onMove={(item, to) => onMove(item.project, to)}
      renderCard={(item) => {
        const city = typeof item.siteAddress?.city === 'string' ? item.siteAddress.city : '';
        const dates = [formatDay(locale, item.startDate), formatDay(locale, item.endDate)].filter(Boolean).join(' – ');
        return (
          <>
            <Link href={`/projects/${item._id}`} className="line-clamp-2 block text-sm font-semibold hover:text-primary">
              {item.name}
            </Link>
            <p className="truncate text-xs text-muted-foreground" title={item.client?.name ?? undefined}>
              {item.number}
              {item.client?.name ? ` · ${item.client.name}` : ''}
            </p>
            {city ? (
              <p className="flex items-center gap-1 truncate text-xs text-muted-foreground">
                <MapPinIcon className="size-3 shrink-0" aria-hidden />
                {city}
              </p>
            ) : null}
            {dates ? (
              <p className="flex items-center gap-1 text-xs text-muted-foreground">
                <CalendarIcon className="size-3 shrink-0" aria-hidden />
                {dates}
              </p>
            ) : null}
            {item.progressPercent != null ? <ProjectProgressBar percent={item.progressPercent} /> : null}
            <div className="flex items-center justify-between gap-2">
              <UserAvatarStack people={item.team ?? []} max={3} label={t('colTeam')} />
              <MoneyOrHidden euros={item.budget?.contractExclTax} className="text-xs font-semibold" />
            </div>
          </>
        );
      }}
    />
  );
}
