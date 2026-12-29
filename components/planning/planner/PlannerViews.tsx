'use client';

import { useState, type CSSProperties, type DragEvent, type ReactNode } from 'react';

import { BlockCard, type CardContext } from '@/components/planning/planner/BlockCard';
import { paletteOf } from '@/components/planning/planner/palette';
import { isLuxembourgHoliday } from '@/lib/hr/public-holidays';
import { translate } from '@/lib/i18n/messages';
import { toMinutes, type BoardBlock } from '@/lib/planning/board';
import { blockInRow, cardsOf, ganttRuns, laneBlocks, rowWorksOn, timelineHours, type CellCard, type PlannerRow } from '@/lib/planning/planner-view';
import type { BoardResult } from '@/lib/planning/board';
import type { PlanningGrouping } from '@/lib/planning/resources';
import { cn } from '@/lib/utils';

export type ViewProps = {
  rows: PlannerRow[];
  days: string[];
  blocks: BoardBlock[];
  grouping: PlanningGrouping;
  board: BoardResult;
  context: CardContext;
  today: string;
  rowHeight: number;
  rowLabel: string;
  selectedId: string | null;
  onOpen: (card: CellCard) => void;
  /** A click on a row label: the row's details under the grid (spec §4: expand a project / team / resource). */
  onOpenRow?: (row: PlannerRow) => void;
  selectedRowId?: string | null;
  /** Person grouping: drag a block (or, in move mode, click a cell) to move / reassign it. */
  canMove: boolean;
  moving: boolean;
  onDropAt: (target: { rowId: string; day: string; minute?: number }) => void;
  onShowDay: (day: string) => void;
};

const LABEL_WIDTH = 'var(--planner-label-w, 13rem)';
const DRAG_TYPE = 'application/x-roby-block';

function weekdayLabel(locale: 'en' | 'fr', day: string, options: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { ...options, timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));
}

const isoWeekday = (day: string) => {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  return weekday === 0 ? 7 : weekday;
};

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

/**
 * The pinned row label. Spec §4: project rows show supervisor · dates and their progress (bar + figure, never colour
 * alone); a click on the label opens the row's details (its resources and bookings of the period) under the grid.
 */
function RowHeader({ row, height, onOpen, selected }: { row: PlannerRow; height: number; onOpen?: (row: PlannerRow) => void; selected?: boolean }) {
  const colors = row.color ? paletteOf(row.color) : null;
  const progress = typeof row.progress === 'number' ? Math.max(0, Math.min(100, Math.round(row.progress))) : null;
  const body = (
    <>
      <span
        className={cn('grid size-8 shrink-0 place-items-center rounded-full text-xs font-bold', colors ? cn(colors.card) : 'bg-sky-50 text-sky-900 dark:bg-sky-950 dark:text-sky-100')}
        aria-hidden
      >
        {initials(row.name)}
      </span>
      <span className="min-w-0 flex-1 text-left">
        <strong className={cn('text-[13px] font-semibold', row.subtitle || row.meta ? 'block truncate' : 'line-clamp-2 leading-tight break-words')} title={row.name}>{row.name}</strong>
        {row.subtitle ? <small className="block truncate text-xs text-slate-600 dark:text-slate-300">{row.subtitle}</small> : null}
        {row.meta ? <small className="block truncate text-xs text-slate-600 dark:text-slate-300">{row.meta}</small> : null}
        {progress !== null ? (
          <span className="mt-0.5 flex items-center gap-1.5">
            <span className="h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-muted" aria-hidden>
              <span className="block h-full rounded-full bg-emerald-600" style={{ width: `${progress}%` }} />
            </span>
            <small className="shrink-0 text-xs tabular-nums text-slate-600 dark:text-slate-300">{progress} %</small>
          </span>
        ) : null}
      </span>
    </>
  );
  return (
    <div className={cn('sticky left-0 z-10 flex items-center gap-2 border-r border-b bg-background px-2 py-1', selected && 'bg-sky-50 dark:bg-sky-950/40')} style={{ minHeight: height }} role="rowheader" data-testid={`planner-row-${row.id}`}>
      {onOpen ? (
        <button
          type="button"
          className="-mx-1 flex min-w-0 flex-1 items-center gap-2 rounded px-1 py-0.5 hover:bg-muted/70 focus-visible:outline-2 focus-visible:outline-ring"
          aria-pressed={Boolean(selected)}
          onClick={() => onOpen(row)}
          data-testid={`planner-row-open-${row.id}`}
        >
          {body}
        </button>
      ) : (
        body
      )}
    </div>
  );
}

function dragStart(event: DragEvent<HTMLButtonElement>, card: CellCard) {
  event.dataTransfer.setData(DRAG_TYPE, card.block.id);
  event.dataTransfer.setData('text/plain', card.block.id);
  event.dataTransfer.effectAllowed = 'move';
}

function DropCell({
  children,
  enabled,
  moving,
  onDrop,
  className,
  style,
  label,
  testId,
  state,
}: {
  children: ReactNode;
  /** assigned / absent / available / off: what the cell holds (tests and assistive styling). */
  state?: string;
  enabled: boolean;
  moving: boolean;
  onDrop: (event: DragEvent<HTMLDivElement> | null) => void;
  className?: string;
  style?: CSSProperties;
  label: string;
  testId?: string;
}) {
  const [over, setOver] = useState(false);
  return (
    <div
      role="gridcell"
      data-label={label}
      data-testid={testId}
      data-state={state}
      className={cn('min-w-0 border-r border-b', over && 'bg-sky-50 outline-2 -outline-offset-2 outline-sky-500 outline-dashed dark:bg-sky-950/40', moving && enabled && 'cursor-pointer hover:bg-sky-50 dark:hover:bg-sky-950/30', className)}
      style={style}
      onDragOver={
        enabled
          ? (event) => {
              if (!event.dataTransfer.types.includes(DRAG_TYPE)) return;
              event.preventDefault();
              setOver(true);
            }
          : undefined
      }
      onDragLeave={enabled ? () => setOver(false) : undefined}
      onDrop={
        enabled
          ? (event) => {
              event.preventDefault();
              setOver(false);
              onDrop(event);
            }
          : undefined
      }
      onClick={moving && enabled ? () => onDrop(null) : undefined}
    >
      {/* Read first (who and when), then what the cell shows: the visible text stays part of the name (WCAG 2.5.3). */}
      <span className="sr-only">{label}</span>
      {children}
    </div>
  );
}

/** Week (and the mobile single day): rows × day columns, pinned header and first column (mockup « Construction »). */
export function WeekBoard(props: ViewProps) {
  const { rows, days, blocks, grouping, board, context, today, rowHeight } = props;
  const columns = `${LABEL_WIDTH} repeat(${days.length}, minmax(${days.length > 1 ? 7.5 : 12}rem, 1fr))`;
  const dropEnabled = props.canMove && grouping === 'person';
  return (
    <div role="grid" aria-rowcount={rows.length + 1} className="grid min-w-max sm:min-w-0" style={{ gridTemplateColumns: columns }} data-testid="planner-week">
      <div className="contents" role="row">
        <div className="sticky top-0 left-0 z-30 border-r border-b bg-muted px-2 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300" role="columnheader">
          {props.rowLabel}
        </div>
        {days.map((day) => (
          <div key={day} role="columnheader" className={cn('sticky top-0 z-20 border-r border-b bg-muted text-center text-xs', day === today && 'bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-100')}>
            <button type="button" onClick={() => props.onShowDay(day)} className="size-full px-2 py-1.5 hover:bg-muted/70" data-testid={`planner-day-${day}`}>
              <span className="inline-block first-letter:uppercase">{weekdayLabel(context.locale, day, { weekday: 'short' })}</span> <b className="text-[13px]">{weekdayLabel(context.locale, day, { day: 'numeric' })}</b>{' '}
              {/* Mockup: « Lun. 14 »; the month stays for screen readers. */}
              <span className="sr-only">{weekdayLabel(context.locale, day, { month: 'short' })}</span>
              {board.settings.publicHolidays && isLuxembourgHoliday(day) ? <span className="block text-[11px] font-medium">{translate(context.locale, 'planner.cells.holiday')}</span> : null}
            </button>
          </div>
        ))}
      </div>
      {rows.map((row) => (
        <div key={row.id} className="contents" role="row">
          <RowHeader row={row} height={rowHeight} onOpen={props.onOpenRow} selected={props.selectedRowId === row.id} />
          {days.map((day) => {
            const cellBlocks = blocks.filter((block) => block.day === day && blockInRow(block, grouping, row.id, board));
            const cards = cardsOf(cellBlocks, grouping);
            const working = rowWorksOn(board, grouping, row.id, day);
            const absent = cellBlocks.some((block) => (block.kind === 'absence' && !block.pending) || block.kind === 'internal');
            const state = absent ? 'absent' : cards.some((card) => card.block.kind !== 'absence') ? 'assigned' : working ? 'available' : 'off';
            return (
              <DropCell
                key={day}
                enabled={dropEnabled}
                moving={props.moving}
                onDrop={() => props.onDropAt({ rowId: row.id, day })}
                label={`${row.name} · ${weekdayLabel(context.locale, day, { weekday: 'long', day: 'numeric', month: 'long' })}`}
                className={cn('flex flex-col justify-center gap-1 p-1', day === today && 'bg-sky-50/50 dark:bg-sky-950/20', !working && 'bg-muted/40')}
                style={{ minHeight: rowHeight }}
                testId={`planner-cell-${row.id}-${day}`}
                state={state}
              >
                {cards.map((card) => (
                  <BlockCard
                    key={card.key}
                    card={card}
                    context={context}
                    onOpen={props.onOpen}
                    selected={props.selectedId === card.block.id}
                    compact={cards.length > 1}
                    draggable={dropEnabled && card.block.kind === 'assignment'}
                    onDragStart={dragStart}
                  />
                ))}
                {cards.length === 0 && grouping === 'person' && working ? (
                  <span className="text-center text-xs text-slate-600 dark:text-slate-300">{translate(context.locale, 'planner.cells.available')}</span>
                ) : null}
              </DropCell>
            );
          })}
        </div>
      ))}
    </div>
  );
}

/** Day: hourly timeline over the working hours, lanes for overlaps (mockup « Garage »). */
export function DayTimeline(props: ViewProps & { dayStart: string; dayEnd: string }) {
  const { rows, blocks, grouping, board, context, rowHeight } = props;
  const day = props.days[0];
  const { start, end, hours } = timelineHours(props.dayStart, props.dayEnd);
  const span = end - start;
  const dropEnabled = props.canMove && grouping === 'person';
  const laneHeight = Math.max(52, Math.min(64, rowHeight - 10));
  return (
    <div role="grid" className="grid min-w-[52rem]" style={{ gridTemplateColumns: `${LABEL_WIDTH} minmax(0, 1fr)` }} data-testid="planner-day">
      <div className="contents" role="row">
        <div className="sticky top-0 left-0 z-30 border-r border-b bg-muted px-2 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300" role="columnheader">
          {props.rowLabel}
        </div>
        <div className="sticky top-0 z-20 grid border-b bg-muted" style={{ gridTemplateColumns: `repeat(${hours.length}, minmax(0, 1fr))` }} role="columnheader">
          {hours.map((hour) => (
            <span key={hour} className="border-l px-1 py-1.5 text-xs text-slate-600 dark:text-slate-300 first:border-l-0">
              {String(hour).padStart(2, '0')}:00
            </span>
          ))}
        </div>
      </div>
      {rows.map((row) => {
        const rowBlocks = blocks.filter((block) => block.day === day && blockInRow(block, grouping, row.id, board));
        const cards = cardsOf(rowBlocks, grouping);
        const laid = laneBlocks(cards.map((card) => ({ card, start: card.block.allDay ? props.dayStart : card.block.start, end: card.block.allDay ? props.dayEnd : card.block.end })));
        const lanes = Math.max(1, ...laid.map((row) => row.lane + 1));
        const height = Math.max(rowHeight, 10 + lanes * (laneHeight + 4));
        const absent = rowBlocks.some((block) => (block.kind === 'absence' && !block.pending) || block.kind === 'internal');
        const working = rowWorksOn(board, grouping, row.id, day);
        const state = absent ? 'absent' : cards.some((card) => card.block.kind !== 'absence') ? 'assigned' : working ? 'available' : 'off';
        return (
          <div key={row.id} className="contents" role="row">
            <RowHeader row={row} height={height} onOpen={props.onOpenRow} selected={props.selectedRowId === row.id} />
            <DropCell
              enabled={dropEnabled}
              moving={props.moving}
              label={row.name}
              className="relative"
              style={{ minHeight: height, backgroundImage: `repeating-linear-gradient(90deg, transparent 0, transparent calc(100% / ${hours.length} - 1px), var(--color-border) calc(100% / ${hours.length} - 1px), var(--color-border) calc(100% / ${hours.length}))` }}
              testId={`planner-track-${row.id}`}
              state={state}
              onDrop={(event) => {
                if (!event) return props.onDropAt({ rowId: row.id, day });
                const rect = (event.currentTarget as HTMLDivElement).getBoundingClientRect();
                const minute = start + Math.round((((event.clientX - rect.left) / rect.width) * span) / 15) * 15;
                props.onDropAt({ rowId: row.id, day, minute });
              }}
            >
              {laid.length === 0 && grouping === 'person' && working ? (
                <span className="absolute inset-0 grid place-items-center text-xs text-slate-600 dark:text-slate-300">{translate(context.locale, 'planner.cells.available')}</span>
              ) : null}
              {laid.map(({ item, lane }) => {
                const from = Math.max(start, toMinutes(item.start));
                const to = Math.min(end, toMinutes(item.end));
                if (to <= from) return null;
                return (
                  <BlockCard
                    key={item.card.key}
                    card={item.card}
                    context={context}
                    onOpen={props.onOpen}
                    selected={props.selectedId === item.card.block.id}
                    draggable={dropEnabled && item.card.block.kind === 'assignment'}
                    onDragStart={dragStart}
                    className="absolute"
                    style={{ left: `calc(${((from - start) / span) * 100}% + 2px)`, width: `calc(${((to - from) / span) * 100}% - 4px)`, top: 5 + lane * (laneHeight + 4), height: laneHeight }}
                  />
                );
              })}
            </DropCell>
          </div>
        );
      })}
    </div>
  );
}

/** Gantt: the month as a timeline, consecutive days of the same work merged into one bar. */
export function GanttBoard(props: ViewProps) {
  const { rows, days, blocks, grouping, board, context, today } = props;
  return (
    <div
      role="grid"
      className="grid"
      // Each day keeps at least 2.25rem: the month fits a desktop screen; long labels are clipped, never widen a day.
      style={{ gridTemplateColumns: `${LABEL_WIDTH} repeat(${days.length}, minmax(2.25rem, 1fr))`, minWidth: `calc(${LABEL_WIDTH} + ${days.length} * 2.25rem)` }}
      data-testid="planner-gantt"
    >
      <div className="contents" role="row">
        <div className="sticky top-0 left-0 z-30 border-r border-b bg-muted px-2 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300" role="columnheader">
          {props.rowLabel}
        </div>
        {days.map((day) => (
          <div key={day} role="columnheader" className={cn('sticky top-0 z-20 border-r border-b bg-muted text-center text-xs', day === today && 'bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-100')}>
            <button type="button" onClick={() => props.onShowDay(day)} className="size-full px-0.5 py-1.5">
              <span className="block">{weekdayLabel(context.locale, day, { weekday: 'narrow' })}</span>
              <b className="text-[12px]">{weekdayLabel(context.locale, day, { day: 'numeric' })}</b>
              <span className="sr-only">{weekdayLabel(context.locale, day, { weekday: 'long', day: 'numeric', month: 'long' })}</span>
            </button>
          </div>
        ))}
      </div>
      {rows.map((row) => {
        const perDay = days.map((day) => blocks.filter((block) => block.day === day && blockInRow(block, grouping, row.id, board)));
        const runs = ganttRuns(perDay);
        const lanes = Math.max(1, ...runs.map((run) => run.lane + 1));
        return (
          <div key={row.id} className="contents" role="row">
            <RowHeader row={row} height={Math.max(44, 8 + lanes * 32)} onOpen={props.onOpenRow} selected={props.selectedRowId === row.id} />
            <div role="gridcell" className="grid gap-y-1 border-b p-1" style={{ gridColumn: `span ${days.length}`, gridTemplateColumns: `repeat(${days.length}, minmax(2.25rem, 1fr))`, gridAutoRows: '28px' }}>
              {runs.map((run) => (
                <div key={`${run.block.id}-${run.start}`} style={{ gridColumn: `${run.start + 1} / ${run.end + 2}`, gridRow: run.lane + 1 }} className="min-w-0 px-px">
                  <BlockCard card={{ key: run.block.id, block: run.block, blocks: [run.block], userIds: run.block.userIds }} context={context} onOpen={props.onOpen} compact bare className="h-full justify-center" />
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** Month: a calendar of the month with the number of planned items per day; a day opens the day view (mockup). */
export function MonthGrid(props: Pick<ViewProps, 'days' | 'blocks' | 'context' | 'today' | 'onShowDay'> & { showWeekend: boolean; counts: ReadonlyMap<string, number> }) {
  const { days, blocks, context, today } = props;
  const columns = props.showWeekend ? 7 : 5;
  const visible = days.filter((day) => props.showWeekend || isoWeekday(day) <= 5);
  const offset = visible.length ? Math.min(columns - 1, isoWeekday(visible[0]) - 1) : 0;
  return (
    <div className="grid" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }} data-testid="planner-month">
      {Array.from({ length: offset }, (_, index) => (
        <div key={`blank-${index}`} className="min-h-16 border-r border-b bg-muted/30" />
      ))}
      {visible.map((day) => {
        const work = props.counts.get(day) ?? 0;
        const absent = new Set(blocks.filter((block) => block.day === day && block.kind === 'absence' && !block.pending).flatMap((block) => block.userIds)).size;
        return (
          <div key={day} className={cn('flex min-h-16 flex-col gap-1 border-r border-b p-1.5', day === today && 'bg-sky-50 dark:bg-sky-950/30')}>
            <strong className="text-[12px]">
              <span className="inline-block font-normal text-slate-600 dark:text-slate-300 first-letter:uppercase">{weekdayLabel(context.locale, day, { weekday: 'short' })} </span>
              {weekdayLabel(context.locale, day, { day: 'numeric' })}
            </strong>
            {work ? (
              <button type="button" onClick={() => props.onShowDay(day)} className="rounded bg-sky-50 px-1.5 py-1 text-left text-xs font-medium text-sky-900 hover:bg-sky-100 dark:bg-sky-950 dark:text-sky-100" data-testid={`planner-month-${day}`}>
                {translate(context.locale, work === 1 ? 'planner.cells.dayCount_one' : 'planner.cells.dayCount', { count: work })}
              </button>
            ) : null}
            {absent ? (
              <span className="text-xs text-muted-foreground">
                {translate(context.locale, 'planner.legend.unavailable')} · {absent}
              </span>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

/** List: everything of the week in time order (date, hours, card, people). */
export function ListView(props: Pick<ViewProps, 'blocks' | 'context' | 'onOpen' | 'selectedId'> & { grouping: PlanningGrouping }) {
  const { blocks, context } = props;
  // Grouped day by day (one entry per job and day), never across days.
  const listDays = [...new Set(blocks.map((block) => block.day))].sort();
  const cards = listDays.flatMap((day) => cardsOf(blocks.filter((block) => block.day === day), 'project'));
  if (cards.length === 0) return <p className="p-6 text-center text-sm text-muted-foreground">{translate(context.locale, 'planner.cells.nothing')}</p>;
  const sorted = [...cards].sort((a, b) => (a.block.day === b.block.day ? toMinutes(a.block.start) - toMinutes(b.block.start) : a.block.day < b.block.day ? -1 : 1));
  return (
    <ul className="divide-y" data-testid="planner-list">
      {sorted.map((card) => (
        <li key={card.key} className="grid grid-cols-[5.5rem_minmax(0,1fr)] items-center gap-3 px-3 py-2 sm:grid-cols-[7rem_minmax(0,1fr)_minmax(0,14rem)]">
          <span className="text-[12px]">
            <strong className="block first-letter:uppercase">{weekdayLabel(context.locale, card.block.day, { weekday: 'short', day: 'numeric', month: 'short' })}</strong>
            <small className="text-muted-foreground">
              {card.block.start}–{card.block.end}
            </small>
          </span>
          <BlockCard card={card} context={{ ...context, grouping: 'person' }} onOpen={props.onOpen} selected={props.selectedId === card.block.id} />
          <span className="col-start-2 truncate text-[12px] text-muted-foreground sm:col-start-auto">{card.userIds.map((id) => context.names.get(id) ?? '').filter(Boolean).join(', ') || '—'}</span>
        </li>
      ))}
    </ul>
  );
}
