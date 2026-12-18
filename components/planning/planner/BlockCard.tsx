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
  if (block.allDay || (block.start === '00:00' && block.end === '24:00')) return `${context.dayStart}–${context.dayEnd}`;
  return range(block);
}

/** Heading and detail line of a card (mockups: project first, then « hours · task »; garage: vehicle first). */
export function cardTexts(card: CellCard, context: CardContext): { heading: string; detail: string; status: string | null } {
  const { block } = card;
  const t = (key: string, vars?: Record<string, string | number>) => translate(context.locale, key, vars);
  if (block.kind === 'absence') return { heading: absenceText(block, context.locale), detail: blockHours(block, context), status: null };
  if (block.kind === 'internal') return { heading: block.title, detail: blockHours(block, context), status: null };
  const people = card.userIds.length > 1 ? t('planner.cells.people', { count: card.userIds.length }) : card.userIds.length === 1 ? (context.names.get(card.userIds[0]) ?? '') : '';
  let heading = block.title;
  let extra = context.grouping === 'person' ? block.task : people || block.task;
  if (context.grouping === 'project' || (context.grouping === 'vehicle' && context.workshop)) {
    heading = block.task || block.title;
    extra = people;
  }
  const status = simpleStatus(block.status);
  return {
    heading: heading || block.task || '—',
    detail: [blockHours(block, context), extra].filter(Boolean).join(' · '),
    status: context.workshop && status !== 'planned' ? t(`planner.statuses.${status}`) : null,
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
  className?: string;
  style?: React.CSSProperties;
  selected?: boolean;
}) {
  const { block } = card;
  const texts = cardTexts(card, context);
  const unavailable = block.kind === 'absence' || block.kind === 'internal';
  const colors = paletteOf(unavailable ? 'slate' : context.colorOf(block));
  const label = [texts.heading, texts.detail, texts.status, block.conflict ? translate(context.locale, 'planner.cells.conflict') : null].filter(Boolean).join(' · ');
  return (
    <button
      type="button"
      draggable={draggable}
      onDragStart={draggable && onDragStart ? (event) => onDragStart(event, card) : undefined}
      onClick={() => onOpen(card)}
      title={label}
      aria-label={label}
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
        {block.conflict ? (
          <span className="ml-auto inline-flex shrink-0 items-center gap-0.5 rounded bg-red-600 px-1 text-[10px] font-semibold text-white">
            <AlertTriangleIcon className="size-3" aria-hidden />
            {translate(context.locale, 'planner.cells.conflict')}
          </span>
        ) : null}
      </span>
      {!compact ? <span className="truncate text-[11px] opacity-90">{texts.detail}</span> : null}
      {!compact && texts.status ? <span className="truncate text-[10px] font-semibold">{texts.status}</span> : null}
    </button>
  );
}
