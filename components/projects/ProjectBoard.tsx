'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';

import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type UniqueIdentifier,
} from '@dnd-kit/core';
import { GripVerticalIcon, MoveRightIcon } from 'lucide-react';

import { UserAvatarStack } from '@/components/business/UserAvatarStack';
import { sortableAccessibility } from '@/components/dnd/sortable-accessibility';
import { PROJECT_STATUS_STYLES, projectStatusLabel } from '@/components/projects/ProjectStatusBadge';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import type { ProjectListItem, ProjectStatus } from '@/hooks/useProjects';
import { translate } from '@/lib/i18n/messages';
import { allowedProjectStatuses, PROJECT_STATUSES } from '@/lib/projects/status';
import { cn } from '@/lib/utils';

const COLUMN_PREFIX = 'col:';

function ProjectCard({
  project,
  role,
  canEdit,
  onMove,
}: {
  project: ProjectListItem;
  role: string | undefined;
  canEdit: boolean;
  onMove: (project: ProjectListItem, to: ProjectStatus) => void;
}) {
  const { locale } = useLocale();
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id: project._id, disabled: !canEdit });
  const targets = allowedProjectStatuses(project.status, role);
  const style = transform ? { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)` } : undefined;
  return (
    <li
      ref={setNodeRef}
      style={style}
      className={cn('rounded-xl border bg-card p-3 shadow-sm', isDragging && 'relative z-20 opacity-80 shadow-lg')}
      data-testid={`project-card-${project.number}`}
    >
      <div className="flex items-start gap-2">
        {canEdit ? (
          <button
            type="button"
            className="mt-0.5 inline-flex size-8 shrink-0 cursor-grab touch-none items-center justify-center rounded text-muted-foreground hover:bg-muted"
            aria-label={`${translate(locale, 'projects.ui.moveTo')}: ${project.number} ${project.name}`}
            {...attributes}
            {...listeners}
          >
            <GripVerticalIcon className="size-4" aria-hidden />
          </button>
        ) : null}
        <div className="min-w-0 flex-1 space-y-1">
          <Link href={`/projects/${project._id}`} className="block truncate text-sm font-semibold hover:text-primary">
            {project.name}
          </Link>
          <p className="truncate text-xs text-muted-foreground">
            {project.number}
            {project.client?.name ? ` · ${project.client.name}` : ''}
          </p>
          <div className="flex items-center justify-between gap-2 pt-1">
            <UserAvatarStack people={project.team ?? []} max={3} label={translate(locale, 'projects.ui.colTeam')} />
            {canEdit && targets.length > 0 ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button type="button" variant="ghost" size="sm" className="h-8 gap-1 px-2 text-xs" data-testid={`project-move-${project.number}`}>
                    <MoveRightIcon className="size-3.5" aria-hidden />
                    {translate(locale, 'projects.ui.moveTo')}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuLabel>{translate(locale, 'projects.ui.moveTo')}</DropdownMenuLabel>
                  {targets.map((to) => (
                    <DropdownMenuItem key={to} onSelect={() => onMove(project, to)} data-testid={`project-move-${project.number}-${to}`}>
                      {projectStatusLabel(locale, to)}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
          </div>
        </div>
      </div>
    </li>
  );
}

function Column({ status, children, count }: { status: ProjectStatus; children: React.ReactNode; count: number }) {
  const { locale } = useLocale();
  const { setNodeRef, isOver } = useDroppable({ id: `${COLUMN_PREFIX}${status}` });
  const label = projectStatusLabel(locale, status);
  return (
    <section
      ref={setNodeRef}
      className={cn('flex w-72 shrink-0 snap-start flex-col rounded-2xl border bg-muted/40 p-2', isOver && 'ring-2 ring-primary')}
      aria-label={translate(locale, 'projects.ui.columnLabel', { status: label, count })}
      data-testid={`project-board-col-${status}`}
    >
      <h3 className="flex items-center justify-between px-1 pb-2 text-sm font-semibold">
        <span className={cn('rounded-full px-2 py-0.5 text-[11px]', PROJECT_STATUS_STYLES[status])}>{label}</span>
        <span className="text-xs text-muted-foreground">{count}</span>
      </h3>
      {children}
    </section>
  );
}

/**
 * M03/F2: projects by status. Dragging a card onto a column (pointer, touch or keyboard) or picking it in the
 * "Move to" menu calls onMove; an invalid move is refused by the caller and the card snaps back (it only
 * moves when the list reloads after a successful POST /status).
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
  const [activeId, setActiveId] = useState<UniqueIdentifier | null>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 6 } }),
    useSensor(KeyboardSensor)
  );
  const byId = useMemo(() => new Map(projects.map((project) => [project._id, project])), [projects]);
  const accessibility = useMemo(
    () =>
      sortableAccessibility(locale, (id) => {
        const key = String(id);
        if (key.startsWith(COLUMN_PREFIX)) return projectStatusLabel(locale, key.slice(COLUMN_PREFIX.length) as ProjectStatus);
        const project = byId.get(key);
        return project ? `${project.number} ${project.name}` : key;
      }),
    [byId, locale]
  );

  function handleDragEnd(event: DragEndEvent) {
    setActiveId(null);
    const project = byId.get(String(event.active.id));
    const over = event.over ? String(event.over.id) : null;
    if (!project || !over?.startsWith(COLUMN_PREFIX)) return;
    const to = over.slice(COLUMN_PREFIX.length) as ProjectStatus;
    if (to !== project.status) onMove(project, to);
  }

  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">{translate(locale, 'projects.ui.boardHint')}</p>
      <DndContext
        sensors={sensors}
        accessibility={accessibility}
        onDragStart={(event) => setActiveId(event.active.id)}
        onDragCancel={() => setActiveId(null)}
        onDragEnd={handleDragEnd}
      >
        <div
          className={cn('flex snap-x snap-mandatory gap-3 overflow-x-auto pb-3', activeId && 'snap-none')}
          role="region"
          aria-label={translate(locale, 'projects.ui.board')}
          tabIndex={0}
          data-testid="project-board"
        >
          {PROJECT_STATUSES.map((status) => {
            const items = projects.filter((project) => project.status === status);
            return (
              <Column key={status} status={status} count={items.length}>
                {items.length === 0 ? (
                  <p className="px-1 py-6 text-center text-xs text-muted-foreground">{translate(locale, 'projects.ui.emptyColumn')}</p>
                ) : (
                  <ul className="space-y-2">
                    {items.map((project) => (
                      <ProjectCard key={project._id} project={project} role={role} canEdit={canEdit} onMove={onMove} />
                    ))}
                  </ul>
                )}
              </Column>
            );
          })}
        </div>
      </DndContext>
    </div>
  );
}
