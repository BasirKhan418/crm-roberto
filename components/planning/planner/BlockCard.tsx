'use client';

import type { DragEvent } from 'react';

import { AlertTriangleIcon } from 'lucide-react';

import { paletteOf } from '@/components/planning/planner/palette';
import { translate } from '@/lib/i18n/messages';
import type { BoardBlock } from '@/lib/planning/board';
import { simpleStatus, type CellCard } from '@/lib/planning/planner-view';
import type { PlanningGrouping } from '@/lib/planning/resources';
import { cn } from '@/lib/utils';

export type CardContext = {
  locale: 'en' | 'fr';
  grouping: PlanningGrouping;
  workshop: boolean;
  names: ReadonlyMap<string, string>;
  /** Colour of a block (project colour, or the department in the workshop). */
  colorOf: (block: BoardBlock) => string;
  dayStart: string;
  dayEnd: string;
  /** People booked together with a machine (operator, spec §4 « Material & vehicle »). */
  operatorsOf?: (block: BoardBlock) => string[];
};

const range = (block: Pick<BoardBlock, 'start' | 'end'>) => `${block.start}–${block.end === '24:00' ? '24:00' : block.end}`;

/** « Holiday » / « Unavailable » (+ half day, pending), as the viewer may see it (A04). */
export function absenceText(block: BoardBlock, locale: 'en' | 'fr'): string {
  const type = block.absenceType ? translate(locale, `absences.types.${block.absenceType}`) : translate(locale, 'planner.cells.unavailable');
  const parts = [type];
  if (block.half) parts.push(translate(locale, `planner.cells.${block.half}`));
  if (block.pending) parts.push(translate(locale, 'planner.cells.pending'));
  return parts.join(' · ');
}

export function blockHours(block: BoardBlock, context: Pick<CardContext, 'dayStart' | 'dayEnd'>): string {
  if (block.kind === 'absence' && block.allDay) return `${context.dayStart}–${context.dayEnd}`;
  // A half day is shown within the working day: « 11:45–16:00 », never « 11:45–24:00 ».
  if (block.kind === 'absence') return `${block.start === '00:00' ? context.dayStart : block.start}–${block.end === '24:00' ? context.dayEnd : block.end}`;
  if (block.allDay || (block.start === '00:00' && block.end === '24:00')) return `${context.dayStart}–${context.dayEnd}`;
  return range(block);
}

/**
 * The lines of a card, as in the approved mockups: the name (project / vehicle / « Congé »), then the hours and the
 * task (« 07:30–16:00 · Gros œuvre »); the garage adds the status (« VW Golf 8 / Révision · 08:00–10:00 / En cours »).
 */
export function cardTexts(card: CellCard, context: CardContext): { heading: string; line: string | null; meta: string; hours: string } {
  const { block } = card;
  const t = (key: string, vars?: Record<string, string | number>) => translate(context.locale, key, vars);
  const wholeDay = block.allDay || (block.start === '00:00' && block.end === '24:00');
  if (block.kind === 'absence') {
    const typed = Boolean(block.absenceType);
    // Approved mockup: « Congé / 07:30–16:00 » on a hatched cell; colleagues read « Indisponible » (A04).
    const when = blockHours(block, context);
    const line = [when, block.half ? t(`planner.cells.${block.half}`) : null, block.pending ? t('planner.cells.pending') : null].filter(Boolean).join(' · ');
    return {
      heading: typed ? t(`absences.types.${block.absenceType}`) : t('planner.cells.unavailable'),
      line,
      meta: '',
      hours: wholeDay && !block.half ? t('planner.cells.allDay') : when,
    };
  }
  if (block.kind === 'internal') {
    const when = wholeDay ? t('planner.cells.allDay') : blockHours(block, context);
    return { heading: block.title, line: [when, block.task].filter(Boolean).join(' · '), meta: '', hours: when };
  }
  const userIds = card.userIds.length || context.grouping !== 'resource' || !context.operatorsOf ? card.userIds : context.operatorsOf(block);
  const people = userIds.length > 1 ? t('planner.cells.people', { count: userIds.length }) : userIds.length === 1 ? (context.names.get(userIds[0]) ?? '') : '';
  let heading = block.title;
  let line = context.grouping === 'person' ? block.task : context.grouping === 'resource' ? [block.task, people].filter(Boolean).join(' · ') : userIds.length > 1 ? people : block.task || people;
  if (context.grouping === 'project' || (context.grouping === 'vehicle' && context.workshop)) {
    heading = block.task || block.title;
    line = people;
  }
  const status = simpleStatus(block.status);
  const statusText = context.workshop && status !== 'planned' ? t(`planner.statuses.${status}`) : null;
  const hours = blockHours(block, context);
  if (context.workshop) {
    // Approved garage mockup: « VW Golf 8 / Révision 60 000 km · 08:00–10:00 / En cours »; on vehicle rows
    // « Révision 60 000 km / Ricardo Silva · 08:00–10:00 / En cours ». The status line only when there is one.
    if (context.grouping === 'vehicle') return { heading: block.task || block.title || '—', line: [people, hours].filter(Boolean).join(' · '), meta: statusText ?? '', hours };
    const operation = block.task && block.task !== block.title ? block.task : null;
    return { heading: block.title || block.task || '—', line: [operation, hours].filter(Boolean).join(' · '), meta: statusText ?? '', hours };
  }
  // Approved construction mockup: « Villa Bissen / 07:30–16:00 · Gros œuvre » — two lines.
  return {
    heading: heading || block.task || '—',
    line: [hours, line].filter(Boolean).join(' · '),
    meta: '',
    hours,
  };
}

/** One card of the grid, timeline or list. A button: Enter / click opens the details (P04). */
export function BlockCard({
  card,
  context,
  onOpen,
  draggable = false,
  onDragStart,
  compact = false,
  bare = false,
  className,
  style,
  selected = false,
}: {
  card: CellCard;
  context: CardContext;
  onOpen: (card: CellCard) => void;
  draggable?: boolean;
  onDragStart?: (event: DragEvent<HTMLButtonElement>, card: CellCard) => void;
  compact?: boolean;
  /** Gantt bars: the name only (hours and task in the tooltip and the details). */
  bare?: boolean;
  className?: string;
  style?: React.CSSProperties;
  selected?: boolean;
}) {
  const { block } = card;
  const texts = cardTexts(card, context);
  const unavailable = block.kind === 'absence' || block.kind === 'internal';
  const colors = paletteOf(unavailable ? 'slate' : context.colorOf(block));
  const label = [texts.heading, texts.line, texts.meta, block.conflict ? translate(context.locale, 'planner.cells.conflict') : null].filter(Boolean).join(' · ');
  return (
    <button
      type="button"
      draggable={draggable}
      onDragStart={draggable && onDragStart ? (event) => onDragStart(event, card) : undefined}
      onClick={() => onOpen(card)}
      title={label}
      aria-pressed={selected}
      data-testid={`planner-block-${block.kind}`}
      data-block-id={block.id}
      data-record={block.recordId}
      style={style}
      className={cn(
        'flex w-full min-w-0 flex-col items-stretch gap-0.5 overflow-hidden rounded-md border-0 border-l-[3px] px-1.5 py-1 text-left leading-tight transition hover:brightness-[0.97] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-500',
        colors.card,
        colors.accent,
        block.kind === 'absence' &&
          'bg-[repeating-linear-gradient(135deg,var(--color-slate-100)_0_7px,var(--color-white)_7px_9px)] text-slate-700 dark:bg-[repeating-linear-gradient(135deg,var(--color-slate-800)_0_7px,var(--color-slate-900)_7px_9px)] dark:text-slate-200',
        block.pending && 'border-dashed opacity-80',
        block.conflict && 'ring-2 ring-red-500/70 ring-inset',
        selected && 'outline-2 outline-sky-500',
        draggable && 'cursor-grab active:cursor-grabbing',
        className
      )}
    >
      <span className="flex min-w-0 items-center gap-1">
        <strong className="truncate text-[12px] font-semibold">{texts.heading}</strong>
        {compact && !bare ? <span className="ml-auto shrink-0 text-[10px] opacity-80">{texts.hours}</span> : null}
        {block.conflict ? (
          // Compact cards keep the name readable: the badge is the icon alone (the word stays in the label and tooltip).
          <span className={cn('inline-flex shrink-0 items-center gap-0.5 rounded bg-red-600 px-1 text-[10px] font-semibold text-white', !compact && 'ml-auto')}>
            <AlertTriangleIcon className="size-3" aria-hidden />
            {compact ? <span className="sr-only">{translate(context.locale, 'planner.cells.conflict')}</span> : translate(context.locale, 'planner.cells.conflict')}
          </span>
        ) : null}
      </span>
      {!compact && texts.line ? <span className="truncate text-[11px] opacity-90">{texts.line}</span> : null}
      {!compact && texts.meta ? <span className={cn('truncate text-[10.5px] opacity-80', context.workshop && 'font-semibold')}>{texts.meta}</span> : null}
      {/* The name read aloud starts with the visible text (WCAG 2.5.3); what a compact card hides follows it. */}
      {compact && (texts.line || texts.meta) ? <span className="sr-only">{`, ${[texts.line, texts.meta].filter(Boolean).join(', ')}`}</span> : null}
    </button>
  );
}
