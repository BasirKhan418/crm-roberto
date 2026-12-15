'use client';

import { DndContext, KeyboardSensor, PointerSensor, TouchSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent, type UniqueIdentifier } from '@dnd-kit/core';
import { GripVerticalIcon, UserPlusIcon } from 'lucide-react';

import { sortableAccessibility } from '@/components/dnd/sortable-accessibility';
import { AbsenceIcon, absenceTypeLabel, formatPlanningDay, PersonInitials } from '@/components/planning/planning-shared';
import { DayHeader, gridTemplate } from '@/components/planning/sites-grid';
import { Button } from '@/components/ui/button';
import type { PlanningPersonRow, PlanningResult, PlanningSite } from '@/lib/planning/build-planning';
import type { PlanningGranularity } from '@/lib/planning/constants';
import { translate, type TranslationLocale } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';

const PERSON_PREFIX = 'person:';
const SITE_PREFIX = 'site:';

type Texts = (key: string, vars?: Record<string, string | number>) => string;

function PersonCell({
  locale,
  t,
  person,
  index,
  day,
  today,
  compact,
  labels,
}: {
  locale: TranslationLocale;
  t: Texts;
  person: PlanningPersonRow;
  index: number;
  day: string;
  today: string;
  compact: boolean;
  labels: PlanningResult['projectLabels'];
}) {
  const availability = person.availabilityByBucket[index] ?? 'available';
  const type = person.absenceTypeByBucket[index] ?? null;
  const status = person.absenceStatusByBucket[index] ?? null;
  const projectIds = person.assignmentsByBucket[index] ?? [];
  // Test report v3 I19: the chantier team shows on the chantier's days (outlined: not planned by an assignment).
  const teamIds = availability === 'absent' ? [] : (person.teamByBucket?.[index] ?? []);
  const typeLabel = absenceTypeLabel(locale, type);
  const nameOf = (id: string) => (labels[id] ? `${labels[id].number} ${labels[id].name}` : id);
  const projectNames = projectIds.map(nameOf);
  const date = formatPlanningDay(locale, day, { weekday: 'long', day: 'numeric', month: 'long' });

  const summary = (() => {
    if (availability === 'absent') return t('cellAbsent', { type: typeLabel });
    if (availability === 'partial') return t('cellPartial', { type: typeLabel });
    if (status === 'pending') return t('cellPending', { type: typeLabel });
    return availability === 'assigned' ? t('cellAssigned', { sites: projectNames.join(', ') }) : t('available');
  })();
  const teamSummary = teamIds.length > 0 ? `, ${t('cellTeam', { sites: teamIds.map(nameOf).join(', ') })}` : '';

  return (
    <div
      className={cn('flex min-h-12 flex-col justify-center gap-0.5 border-l px-1 py-1', day === today && 'bg-sky-50/60 dark:bg-sky-950/40')}
      data-testid={`planning-cell-${person.id}-${day}`}
      data-state={availability}
    >
      <span className="sr-only">{`${date}: ${summary}${teamSummary}`}</span>
      {compact ? (
        <span
          aria-hidden
          className={cn(
            'mx-auto inline-flex size-6 items-center justify-center rounded text-[10px] font-semibold',
            availability === 'absent' && 'bg-rose-100 text-rose-900 dark:bg-rose-900/60 dark:text-rose-100',
            availability === 'partial' && 'bg-amber-100 text-amber-900 dark:bg-amber-900/60 dark:text-amber-100',
            availability === 'assigned' && 'bg-sky-100 text-sky-900 dark:bg-sky-900/60 dark:text-sky-100',
            status === 'pending' && 'border border-dashed border-amber-700',
            availability === 'available' && status !== 'pending' && teamIds.length > 0 && 'border border-dashed border-sky-700 text-sky-900 dark:border-sky-300 dark:text-sky-100'
          )}
          title={`${summary}${teamSummary}`}
        >
          {availability === 'absent' || availability === 'partial' ? (
            <AbsenceIcon type={type} className="size-3.5" />
          ) : availability === 'assigned' ? (
            projectIds.length
          ) : status === 'pending' ? (
            '?'
          ) : teamIds.length > 0 ? (
            teamIds.length
          ) : (
            ''
          )}
        </span>
      ) : (
        <div aria-hidden className="flex flex-wrap gap-1">
          {availability === 'absent' || availability === 'partial' ? (
            <span
              className={cn(
                'inline-flex max-w-full items-center gap-1 truncate rounded px-1.5 py-0.5 text-[11px] font-medium',
                availability === 'absent' ? 'bg-rose-100 text-rose-900 dark:bg-rose-900/60 dark:text-rose-100' : 'bg-amber-100 text-amber-900 dark:bg-amber-900/60 dark:text-amber-100'
              )}
            >
              <AbsenceIcon type={type} className="size-3 shrink-0" />
              <span className="truncate">{availability === 'partial' ? t('halfDay', { type: typeLabel }) : typeLabel}</span>
            </span>
          ) : null}
          {status === 'pending' && availability !== 'absent' && availability !== 'partial' ? (
            <span className="inline-flex max-w-full items-center gap-1 truncate rounded border border-dashed border-amber-700 px-1.5 py-0.5 text-[11px] text-amber-900 dark:text-amber-100">
              <AbsenceIcon type={type} className="size-3 shrink-0" />
              <span className="truncate">{t('pendingShort', { type: typeLabel })}</span>
            </span>
          ) : null}
          {projectIds.map((id) => (
            <span key={id} className="max-w-full truncate rounded bg-sky-100 px-1.5 py-0.5 text-[11px] font-medium text-sky-900 dark:bg-sky-900/60 dark:text-sky-100" title={labels[id]?.name}>
              {labels[id]?.number ?? id}
            </span>
          ))}
          {teamIds.map((id) => (
            <span
              key={`team-${id}`}
              className="max-w-full truncate rounded border border-dashed border-sky-700 px-1.5 py-0.5 text-[11px] font-medium text-sky-900 dark:border-sky-300 dark:text-sky-100"
              title={t('teamChip', { name: labels[id]?.name ?? id })}
              data-testid={`planning-team-${person.id}-${day}-${id}`}
            >
              {labels[id]?.number ?? id}
            </span>
          ))}
          {availability === 'available' && status !== 'pending' && teamIds.length === 0 ? <span className="text-[11px] text-muted-foreground">{t('available')}</span> : null}
        </div>
      )}
    </div>
  );
}

function PersonInfo({ t, person, canAssign, onAssign }: { t: Texts; person: PlanningPersonRow; canAssign: boolean; onAssign: (personId: string) => void }) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id: `${PERSON_PREFIX}${person.id}`, disabled: !canAssign });
  const style = transform ? { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)` } : undefined;
  return (
    <div ref={setNodeRef} style={{ ...style, gridRow: 1, gridColumn: 1 }} className={cn('sticky left-0 z-10 flex items-center gap-2 bg-card px-2 py-1.5', isDragging && 'z-30 rounded-lg shadow-lg')}>
      {canAssign ? (
        <button
          type="button"
          className="inline-flex size-8 shrink-0 cursor-grab touch-none items-center justify-center rounded text-muted-foreground hover:bg-muted"
          aria-label={t('dragPerson', { name: person.name })}
          data-testid={`planning-drag-${person.id}`}
          {...attributes}
          {...listeners}
        >
          <GripVerticalIcon className="size-4" aria-hidden />
        </button>
      ) : null}
      <PersonInitials name={person.name} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{person.name}</p>
        {person.jobTitle ? <p className="truncate text-xs text-muted-foreground">{person.jobTitle}</p> : null}
      </div>
      {canAssign ? (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-8 shrink-0"
          aria-label={t('assignPerson', { name: person.name })}
          onClick={() => onAssign(person.id)}
          data-testid={`planning-assign-${person.id}`}
        >
          <UserPlusIcon className="size-4" aria-hidden />
        </Button>
      ) : null}
    </div>
  );
}

function SiteDropTarget({ t, project }: { t: Texts; project: PlanningSite }) {
  const { setNodeRef, isOver } = useDroppable({ id: `${SITE_PREFIX}${project.id}` });
  return (
    <li
      ref={setNodeRef}
      className={cn('rounded-lg border border-dashed px-2.5 py-2 text-xs transition', isOver ? 'border-sky-700 bg-sky-50 dark:bg-sky-950' : 'bg-background')}
      data-testid={`planning-drop-${project.id}`}
      aria-label={t('dropOnSite', { name: `${project.number} ${project.name}` })}
    >
      <span className="block truncate font-semibold">{project.number}</span>
      <span className="block truncate text-muted-foreground">{project.name}</span>
    </li>
  );
}

/**
 * M05/F1: desktop "People" view. Rows = people, cells = absence chip (type icon + label), site chips or "Available"
 * (pending absences dashed, availability unchanged). Planning managers drag a person (grip handle) onto a site of the
 * side list to plan them (the dialog confirms dates and times); the keyboard alternative is the row's "Assign" button
 * (M05-D33).
 */
export function PeopleGrid({
  locale,
  people,
  sites,
  labels,
  days,
  today,
  granularity,
  canAssign,
  onAssign,
}: {
  locale: TranslationLocale;
  people: readonly PlanningPersonRow[];
  sites: readonly PlanningSite[];
  labels: PlanningResult['projectLabels'];
  days: readonly string[];
  today: string;
  granularity: PlanningGranularity;
  canAssign: boolean;
  onAssign: (personId: string, projectId: string | null) => void;
}) {
  const t: Texts = (key, vars) => translate(locale, `planning.ui.${key}`, vars);
  const template = gridTemplate(granularity, days.length);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 6 } }), useSensor(KeyboardSensor));

  const labelOf = (id: UniqueIdentifier) => {
    const value = String(id);
    if (value.startsWith(PERSON_PREFIX)) return people.find((person) => person.id === value.slice(PERSON_PREFIX.length))?.name ?? value;
    const site = sites.find((project) => project.id === value.slice(SITE_PREFIX.length));
    return site ? `${site.number} ${site.name}` : value;
  };

  function handleDragEnd(event: DragEndEvent) {
    const active = String(event.active.id);
    const over = event.over ? String(event.over.id) : null;
    if (!over || !active.startsWith(PERSON_PREFIX) || !over.startsWith(SITE_PREFIX)) return;
    onAssign(active.slice(PERSON_PREFIX.length), over.slice(SITE_PREFIX.length));
  }

  const grid = (
    <div className="relative min-w-0 flex-1 overflow-x-auto rounded-xl border bg-card" role="region" aria-label={t('peopleGridLabel')} tabIndex={0} data-testid="planning-people-grid">
      <div className="min-w-max">
        <div className="sticky top-0 z-20 grid border-b bg-card" style={template}>
          <div className="sticky left-0 z-10 bg-card px-3 py-1.5 text-xs font-semibold text-muted-foreground">{t('personColumn')}</div>
          <DayHeader locale={locale} days={days} today={today} granularity={granularity} />
        </div>
        <ul>
          {people.map((person) => (
            <li key={person.id} className="grid border-b last:border-b-0" style={template} data-testid={`planning-person-${person.id}`}>
              <PersonInfo t={t} person={person} canAssign={canAssign} onAssign={(id) => onAssign(id, null)} />
              {days.map((day, index) => (
                <div key={day} style={{ gridRow: 1, gridColumn: index + 2 }}>
                  <PersonCell locale={locale} t={t} person={person} index={index} day={day} today={today} compact={granularity === 'month'} labels={labels} />
                </div>
              ))}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );

  if (!canAssign) return grid;

  return (
    <DndContext sensors={sensors} onDragEnd={handleDragEnd} accessibility={sortableAccessibility(locale, labelOf)}>
      <div className="flex items-start gap-3">
        {grid}
        <aside className="sticky top-2 w-56 shrink-0 space-y-2 rounded-xl border bg-card p-2.5" aria-labelledby="planning-drop-title">
          <h3 id="planning-drop-title" className="text-sm font-semibold">
            {t('dropTitle')}
          </h3>
          <p className="text-xs text-muted-foreground">{t('dropHint')}</p>
          {sites.length === 0 ? (
            <p className="text-xs text-muted-foreground">{t('dropEmpty')}</p>
          ) : (
            <ul className="max-h-[60vh] space-y-1.5 overflow-y-auto" data-testid="planning-drop-list">
              {sites.map((project) => (
                <SiteDropTarget key={project.id} t={t} project={project} />
              ))}
            </ul>
          )}
        </aside>
      </div>
    </DndContext>
  );
}
