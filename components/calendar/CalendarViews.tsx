'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';

import { LockIcon } from 'lucide-react';

import { colorClasses, filterOfSource, SOURCE_ICON } from '@/components/calendar/source-style';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import type { CalendarFeedItem } from '@/hooks/useCalendar';
import { translate } from '@/lib/i18n/messages';
import {
  dayDate,
  GRID_END_HOUR,
  GRID_START_HOUR,
  gridHours,
  layoutTimedItems,
  MONTH_CHIPS,
  weekdayIndex,
  zonedTime,
  zonedWallTimeToUtc,
} from '@/lib/calendar/view';
import { cn } from '@/lib/utils';

type Locale = 'en' | 'fr';

export type ViewCommonProps = {
  locale: Locale;
  today: string;
  days: string[];
  byDay: Map<string, CalendarFeedItem[]>;
  onOpenEvent: (item: CalendarFeedItem) => void;
  /** Empty-slot click (null when the user cannot create appointments). */
  onCreateAt: ((day: string, time: string | null) => void) | null;
  /**
   * Client UX rule « scroll the grid, not the page »: the height left under the toolbar, measured by the workspace.
   * The grid is capped to it and its body scrolls; null = the grid takes its natural height.
   */
  fitHeight?: number | null;
};

const HOUR_PX = 48;
/** QA A-08: smallest drawn height of a timed item (one line of text), instead of the former 30 minutes. */
const MIN_EVENT_PX = 20;
/** QA A-05: room above 07:00 and below 20:00 so the first and last hour labels can sit centred on their line. */
const GRID_PAD_PX = 8;
/** Today's column in the day/week grid: a light blue wash (the brand primary is navy, which reads as grey/disabled). */
const TODAY_TINT = 'bg-sky-50/70 dark:bg-sky-950/30';

function intl(locale: Locale) {
  return locale === 'fr' ? 'fr-FR' : 'en-GB';
}

export function dayLabel(locale: Locale, day: string, options: Intl.DateTimeFormatOptions = { weekday: 'long', day: 'numeric', month: 'long' }) {
  return new Intl.DateTimeFormat(intl(locale), { ...options, timeZone: 'UTC' }).format(dayDate(day));
}

function cellLabel(locale: Locale, day: string, count: number) {
  const date = dayLabel(locale, day);
  if (count === 0) return translate(locale, 'calendar.ui.cellLabelNone', { date });
  if (count === 1) return translate(locale, 'calendar.ui.cellLabelOne', { date });
  return translate(locale, 'calendar.ui.cellLabel', { date, count });
}

/** One item: computed deadlines navigate to their record; appointments open the appointment panel. */
export function CalendarChip({
  item,
  locale,
  onOpenEvent,
  compact = false,
  className,
  style,
}: {
  item: CalendarFeedItem;
  locale: Locale;
  onOpenEvent: (item: CalendarFeedItem) => void;
  compact?: boolean;
  className?: string;
  style?: React.CSSProperties;
}) {
  const colors = colorClasses(item.color);
  const Icon = SOURCE_ICON[filterOfSource(item.source)] ?? SOURCE_ICON.event;
  const time = item.allDay ? null : zonedTime(new Date(item.start));
  const sourceLabel = translate(locale, filterOfSource(item.source) === 'project' ? 'projects.entityName' : `calendar.sources.${item.source}`);
  // QA A-02: a locked appointment says why it is locked (tooltip on hover / keyboard focus, same text for screen readers).
  const locked = item.readOnly && (item.source === 'event' || item.source === 'internal_event');
  const lockedHint = locked ? translate(locale, 'calendar.ui.lockedHint') : null;
  const content = (
    <>
      <Icon className="size-3.5 shrink-0" aria-hidden />
      {time ? <span className="shrink-0 font-mono tabular-nums">{time}</span> : null}
      <span className="truncate">{item.title}</span>
      <span className="sr-only">
        {' '}
        ({sourceLabel}
        {lockedHint ? `. ${lockedHint}` : ''})
      </span>
      {locked ? <LockIcon className="ml-auto size-3 shrink-0 opacity-60" aria-hidden data-testid="cal-event-lock" /> : null}
    </>
  );
  const classes = cn(
    'flex w-full min-w-0 items-center gap-1 rounded-md border px-1.5 text-left text-xs font-medium hover:brightness-95 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring',
    compact ? 'min-h-6 py-0.5' : 'min-h-11 py-1.5 sm:min-h-8',
    colors.chip,
    className
  );
  if (item.source === 'event' || item.source === 'internal_event') {
    return withLockTooltip(
      <button type="button" className={classes} style={style} onClick={() => onOpenEvent(item)} data-testid={`cal-event-${item.id}`} title={locked ? undefined : item.title}>
        {content}
      </button>,
      item,
      lockedHint
    );
  }
  return (
    <Link href={item.link} className={classes} style={style} data-testid={`cal-event-${item.id}`} title={item.hint ? `${item.title} (${item.hint})` : item.title}>
      {content}
    </Link>
  );
}

export function MonthView({ locale, today, days, byDay, onOpenEvent, onCreateAt, focusMonth, onShowDay, fitHeight }: ViewCommonProps & { focusMonth: string; onShowDay: (day: string) => void }) {
  const weeks = Array.from({ length: days.length / 7 }, (_, index) => days.slice(index * 7, index * 7 + 7));
  const monthLabel = new Intl.DateTimeFormat(intl(locale), { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(dayDate(`${focusMonth}-01`));
  return (
    <div
      role="grid"
      aria-label={monthLabel}
      className={cn('overflow-hidden rounded-xl border bg-card', fitHeight && 'flex flex-col')}
      style={fitHeight ? { maxHeight: fitHeight } : undefined}
      data-testid="cal-month"
    >
      <div role="row" className="grid shrink-0 grid-cols-7 border-b bg-muted/40">
        {weeks[0].map((day) => (
          <div role="columnheader" key={day} className="px-1 py-1.5 text-center text-xs font-semibold text-muted-foreground first-letter:uppercase">
            <span aria-hidden>{dayLabel(locale, day, { weekday: 'short' })}</span>
            <span className="sr-only">{dayLabel(locale, day, { weekday: 'long' })}</span>
          </div>
        ))}
      </div>
      <div role="rowgroup" className={cn(fitHeight && 'min-h-0 flex-1 overflow-y-auto')} data-testid="cal-month-body">
      {weeks.map((week) => (
        <div role="row" key={week[0]} className="grid grid-cols-7 border-b last:border-b-0">
          {week.map((day) => {
            const items = byDay.get(day) ?? [];
            const outside = day.slice(0, 7) !== focusMonth;
            const hidden = items.length - MONTH_CHIPS;
            return (
              <div
                role="gridcell"
                key={day}
                data-testid={`cal-day-${day}`}
                className={cn('min-w-0 border-r last:border-r-0', outside && 'bg-muted/30 text-muted-foreground')}
              >
                {/* The cell is named through this group (a gridcell's own aria-label would hide its visible chips). */}
                <div role="group" aria-label={cellLabel(locale, day, items.length)} className="relative h-full min-h-24 p-1 sm:min-h-28">
                  {onCreateAt ? (
                    <button
                      type="button"
                      tabIndex={-1}
                      aria-label={translate(locale, 'calendar.ui.createAt', { date: dayLabel(locale, day), time: '09:00' })}
                      className="absolute inset-0 cursor-pointer rounded-none hover:bg-muted/40"
                      onClick={() => onCreateAt(day, '09:00')}
                      data-testid={`cal-slot-${day}`}
                    />
                  ) : null}
                  <div className="relative flex flex-col gap-0.5">
                    <span
                      className={cn(
                        'pointer-events-none mb-0.5 inline-flex size-6 items-center justify-center self-end rounded-full text-xs',
                        day === today && 'bg-primary font-semibold text-primary-foreground'
                      )}
                      aria-hidden
                    >
                      {Number(day.slice(8))}
                    </span>
                    {items.slice(0, MONTH_CHIPS).map((item) => (
                      <CalendarChip key={`${item.id}-${day}`} item={item} locale={locale} onOpenEvent={onOpenEvent} compact />
                    ))}
                    {hidden > 0 ? (
                      <button
                        type="button"
                        className="relative min-h-6 rounded px-1 text-left text-xs font-medium text-primary hover:underline"
                        aria-label={translate(locale, 'calendar.ui.moreLabel', { count: hidden, date: dayLabel(locale, day) })}
                        onClick={() => onShowDay(day)}
                        data-testid={`cal-more-${day}`}
                      >
                        {translate(locale, 'calendar.ui.more', { count: hidden })}
                      </button>
                    ) : null}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ))}
      </div>
    </div>
  );
}

/** Current instant, refreshed every minute (the "now" line of the time grid). */
function useNow(intervalMs = 60_000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

/** A locked appointment explains why on hover / keyboard focus (QA A-02); shared by the chip and the grid block. */
function withLockTooltip(trigger: React.ReactElement, item: CalendarFeedItem, hint: string | null) {
  if (!hint) return trigger;
  return (
    <TooltipProvider delayDuration={300}>
      <Tooltip>
        <TooltipTrigger asChild>{trigger}</TooltipTrigger>
        <TooltipContent side="top" className="flex-col items-start gap-0.5" data-testid="cal-event-lock-tooltip">
          <span className="font-medium">{item.title}</span>
          <span className="inline-flex items-center gap-1 opacity-90">
            <LockIcon className="size-3 shrink-0" aria-hidden />
            {hint}
          </span>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

/**
 * One timed item of the day/week grid: accent bar in the source colour, bold title, "08:00 – 09:00 · place" on a
 * second line when the block is tall enough, lock pinned to the top-right corner (never clipped).
 */
function TimedEventBlock({
  item,
  locale,
  onOpenEvent,
  heightPx,
  style,
}: {
  item: CalendarFeedItem;
  locale: Locale;
  onOpenEvent: (item: CalendarFeedItem) => void;
  heightPx: number;
  style: React.CSSProperties;
}) {
  const colors = colorClasses(item.color);
  const start = zonedTime(new Date(item.start));
  const end = zonedTime(new Date(Math.max(new Date(item.end).getTime(), new Date(item.start).getTime())));
  const location = typeof item.event?.location === 'string' && item.event.location ? item.event.location : null;
  const sourceLabel = translate(locale, filterOfSource(item.source) === 'project' ? 'projects.entityName' : `calendar.sources.${item.source}`);
  const locked = item.readOnly && (item.source === 'event' || item.source === 'internal_event');
  const lockedHint = locked ? translate(locale, 'calendar.ui.lockedHint') : null;
  const tall = heightPx >= 38;
  const range = start === end ? start : `${start} – ${end}`;
  const classes = cn(
    // @container: very narrow blocks (several overlapping items in a week column) drop the time and the lock icon
    // instead of drawing them over each other; both stay in the tooltip / title and the screen-reader text.
    '@container/event group/event absolute flex min-w-0 flex-col overflow-hidden rounded-md border border-l-[3px] px-1 text-left text-xs shadow-xs transition-shadow @[4.5rem]/event:px-1.5',
    'hover:z-20 hover:shadow-md focus-visible:z-20 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring',
    tall ? 'justify-start py-1' : 'justify-center py-0',
    colors.chip,
    colors.accent
  );
  const content = (
    <>
      {tall ? (
        <>
          <span className={cn('truncate font-semibold leading-tight', locked && '@[4.5rem]/event:pr-3.5')}>{item.title}</span>
          <span className="truncate text-[11px] leading-tight tabular-nums opacity-80">
            {range}
            {location ? ` · ${location}` : ''}
          </span>
        </>
      ) : (
        <span className={cn('flex min-w-0 items-center gap-1 leading-none', locked && '@[4.5rem]/event:pr-3.5')}>
          <span className="hidden shrink-0 tabular-nums opacity-80 @[6rem]/event:inline">{start}</span>
          <span className="truncate font-semibold">{item.title}</span>
        </span>
      )}
      <span className="sr-only">
        {' '}
        ({range}, {sourceLabel}
        {lockedHint ? `. ${lockedHint}` : ''})
      </span>
      {locked ? <LockIcon className="absolute top-1 right-1 hidden size-3 opacity-60 @[4.5rem]/event:block" aria-hidden data-testid="cal-event-lock" /> : null}
    </>
  );
  if (item.source === 'event' || item.source === 'internal_event') {
    return withLockTooltip(
      <button type="button" className={classes} style={style} onClick={() => onOpenEvent(item)} data-testid={`cal-event-${item.id}`} title={locked ? undefined : `${item.title} (${range})`}>
        {content}
      </button>,
      item,
      lockedHint
    );
  }
  return (
    <Link href={item.link} className={classes} style={style} data-testid={`cal-event-${item.id}`} title={`${item.title} (${range})`}>
      {content}
    </Link>
  );
}

export function TimeGridView({ locale, today, days, byDay, onOpenEvent, onCreateAt, fitHeight }: ViewCommonProps) {
  const hours = gridHours();
  const columns = { gridTemplateColumns: `3.5rem repeat(${days.length}, minmax(0, 1fr))` };
  const gridHeight = hours.length * HOUR_PX;
  const now = useNow();
  const scrollRef = useRef<HTMLDivElement>(null);

  const layouts = useMemo(
    () => new Map(days.map((day) => [day, layoutTimedItems((byDay.get(day) ?? []).filter((item) => !item.allDay), day, MIN_EVENT_PX / HOUR_PX)])),
    [days, byDay]
  );

  // "Now" line: today's column only, inside 07:00–20:00.
  const nowTop = useMemo(() => {
    if (!days.includes(today)) return null;
    const hoursFromStart = (now.getTime() - zonedWallTimeToUtc(today, `${String(GRID_START_HOUR).padStart(2, '0')}:00`).getTime()) / 3_600_000;
    return hoursFromStart >= 0 && hoursFromStart <= hours.length ? hoursFromStart * HOUR_PX : null;
  }, [days, today, now, hours.length]);

  // Open on the useful part of the day: one hour before now on today, else the first item of the period, else 08:00.
  const periodKey = days.join(',');
  const firstTop = useMemo(() => {
    const tops = [...layouts.values()].flat().map((entry) => entry.top);
    return tops.length ? Math.min(...tops) : null;
  }, [layouts]);
  const scrolledFor = useRef<string | null>(null);
  useEffect(() => {
    const body = scrollRef.current;
    if (!body || scrolledFor.current === periodKey) return;
    const targetHours = nowTop !== null ? nowTop / HOUR_PX - 1 : firstTop !== null ? firstTop - 0.5 : 8 - GRID_START_HOUR;
    body.scrollTop = Math.max(0, targetHours * HOUR_PX);
    scrolledFor.current = periodKey;
  }, [periodKey, nowTop, firstTop]);

  return (
    <div className={cn('overflow-hidden rounded-xl border bg-card', fitHeight && 'flex flex-col')} style={fitHeight ? { maxHeight: fitHeight } : undefined} data-testid="cal-timegrid">
      <div
        role="grid"
        className={cn(fitHeight && 'flex min-h-0 flex-1 flex-col')}
        aria-label={days.length === 1 ? dayLabel(locale, days[0]) : `${dayLabel(locale, days[0])} – ${dayLabel(locale, days[days.length - 1])}`}
      >
        <div role="row" className="grid shrink-0 border-b bg-muted/30" style={columns}>
          <div role="columnheader" className="px-1 py-2 text-xs text-muted-foreground">
            <span className="sr-only">{translate(locale, 'calendar.ui.allDay')}</span>
          </div>
          {days.map((day) => {
            const isToday = day === today;
            return (
              <div role="columnheader" key={day} className={cn('flex flex-col items-center gap-0.5 border-l px-1 py-1.5', isToday && TODAY_TINT)} aria-current={isToday ? 'date' : undefined}>
                <span className={cn('text-[11px] font-medium uppercase tracking-wide', isToday ? 'text-primary' : 'text-muted-foreground')}>
                  {dayLabel(locale, day, { weekday: 'short' })}
                </span>
                <span
                  className={cn(
                    'inline-flex size-7 items-center justify-center rounded-full text-sm font-semibold tabular-nums',
                    isToday ? 'bg-primary text-primary-foreground' : 'text-foreground'
                  )}
                >
                  {Number(day.slice(8))}
                </span>
                <span className="sr-only">{dayLabel(locale, day, { weekday: 'long', day: 'numeric', month: 'long' })}</span>
              </div>
            );
          })}
        </div>
        <div role="row" className="grid shrink-0 border-b" style={columns}>
          <div role="rowheader" className="flex items-center justify-end px-1.5 py-1 text-[11px] leading-tight text-muted-foreground">
            {translate(locale, 'calendar.ui.allDay')}
          </div>
          {days.map((day) => {
            const items = (byDay.get(day) ?? []).filter((item) => item.allDay);
            return (
              <div role="gridcell" key={day} className={cn('min-w-0 border-l', day === today && TODAY_TINT)}>
                <div role="group" aria-label={cellLabel(locale, day, items.length)} className="flex h-full min-h-8 min-w-0 flex-col gap-0.5 p-0.5">
                  {items.map((item) => (
                    <CalendarChip key={`${item.id}-${day}`} item={item} locale={locale} onOpenEvent={onOpenEvent} compact />
                  ))}
                </div>
              </div>
            );
          })}
        </div>
        <div
          ref={scrollRef}
          role="rowgroup"
          className={cn('overflow-x-hidden overflow-y-auto', fitHeight ? 'min-h-0 flex-1' : 'max-h-[max(20rem,calc(100dvh-22rem))]')}
          data-testid="cal-timegrid-body"
        >
          <div role="row" className="grid" style={{ ...columns, paddingTop: GRID_PAD_PX, paddingBottom: GRID_PAD_PX }}>
            <div role="rowheader" className="relative" style={{ height: gridHeight }}>
              {/* QA A-05: each label is centred on the line of its hour (07:00 … 20:00). */}
              {[...hours, GRID_END_HOUR].map((hour, index) => (
                <span
                  key={hour}
                  className="absolute right-1.5 -translate-y-1/2 text-[11px] leading-none text-muted-foreground tabular-nums"
                  style={{ top: index * HOUR_PX }}
                  data-testid={`cal-hour-${hour}`}
                >
                  {String(hour).padStart(2, '0')}:00
                </span>
              ))}
              {nowTop !== null ? (
                <span
                  className="absolute right-1 z-10 -translate-y-1/2 rounded bg-red-600 px-1 text-[10px] leading-4 font-semibold text-white tabular-nums"
                  style={{ top: nowTop }}
                  aria-hidden
                >
                  {zonedTime(now)}
                </span>
              ) : null}
            </div>
            {days.map((day) => {
              const timed = (byDay.get(day) ?? []).filter((item) => !item.allDay);
              const layout = layouts.get(day) ?? [];
              const isToday = day === today;
              const weekend = weekdayIndex(day) >= 5;
              return (
                <div role="gridcell" key={day} className={cn('min-w-0 border-l', isToday ? TODAY_TINT : weekend && 'bg-muted/40')}>
                  <div role="group" aria-label={cellLabel(locale, day, timed.length)} className="relative border-b border-border/70" style={{ height: gridHeight }}>
                    {hours.map((hour, index) => {
                      const time = `${String(hour).padStart(2, '0')}:00`;
                      const lines = (
                        <span aria-hidden className="pointer-events-none absolute inset-x-0 top-1/2 border-t border-dotted border-border/40" />
                      );
                      return onCreateAt ? (
                        <button
                          key={hour}
                          type="button"
                          tabIndex={-1}
                          aria-label={translate(locale, 'calendar.ui.createAt', { date: dayLabel(locale, day), time })}
                          className="group/slot absolute inset-x-0 border-t border-border/70 text-left hover:bg-primary/5"
                          style={{ top: index * HOUR_PX, height: HOUR_PX }}
                          onClick={() => onCreateAt(day, time)}
                          data-testid={`cal-slot-${day}-${hour}`}
                        >
                          {lines}
                          <span aria-hidden className="absolute top-1 left-1.5 text-[11px] font-medium text-primary opacity-0 transition-opacity group-hover/slot:opacity-100">
                            + {time}
                          </span>
                        </button>
                      ) : (
                        <div key={hour} className="absolute inset-x-0 border-t border-border/70" style={{ top: index * HOUR_PX, height: HOUR_PX }}>
                          {lines}
                        </div>
                      );
                    })}
                    {layout.map(({ item, top, height, column, columns: count }) => {
                      const heightPx = height * HOUR_PX - 2;
                      return (
                        <TimedEventBlock
                          key={`${item.id}-${day}`}
                          item={item}
                          locale={locale}
                          onOpenEvent={onOpenEvent}
                          heightPx={heightPx}
                          // QA A-06/A-07/A-08: explicit width (never 100% + offset), real-duration height.
                          style={{
                            top: top * HOUR_PX + 1,
                            height: heightPx,
                            left: `calc(${(column / count) * 100}% + 2px)`,
                            width: `calc(${100 / count}% - 4px)`,
                          }}
                        />
                      );
                    })}
                    {isToday && nowTop !== null ? (
                      <div className="pointer-events-none absolute inset-x-0 z-10" style={{ top: nowTop }} data-testid="cal-now-line" aria-hidden>
                        <div className="relative h-0.5 bg-red-600">
                          <span className="absolute -top-[3px] -left-1 size-2 rounded-full bg-red-600" />
                        </div>
                      </div>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
      <p className="sr-only">
        {String(GRID_START_HOUR).padStart(2, '0')}:00–{GRID_END_HOUR}:00
      </p>
    </div>
  );
}

export function AgendaView({ locale, today, days, byDay, onOpenEvent }: Omit<ViewCommonProps, 'onCreateAt'>) {
  const withItems = days.filter((day) => (byDay.get(day) ?? []).length > 0);
  if (withItems.length === 0) {
    return (
      <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground" data-testid="cal-agenda-empty">
        {translate(locale, 'calendar.ui.empty')}
      </p>
    );
  }
  return (
    <ol className="space-y-4" data-testid="cal-agenda">
      {withItems.map((day) => {
        const items = byDay.get(day) ?? [];
        return (
          <li key={day} aria-label={cellLabel(locale, day, items.length)}>
            <h2 className={cn('mb-1.5 text-sm font-semibold first-letter:uppercase', day === today && 'text-primary')}>{dayLabel(locale, day, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</h2>
            <ul className="space-y-1.5">
              {items.map((item) => (
                <li key={`${item.id}-${day}`}>
                  <CalendarChip item={item} locale={locale} onOpenEvent={onOpenEvent} className="text-sm" />
                </li>
              ))}
            </ul>
          </li>
        );
      })}
    </ol>
  );
}
