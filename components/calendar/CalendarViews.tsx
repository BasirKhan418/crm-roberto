'use client';

import Link from 'next/link';

import { LockIcon } from 'lucide-react';

import { colorClasses, filterOfSource, SOURCE_ICON } from '@/components/calendar/source-style';
import type { CalendarFeedItem } from '@/hooks/useCalendar';
import { translate } from '@/lib/i18n/messages';
import {
  dayDate,
  GRID_END_HOUR,
  GRID_START_HOUR,
  gridHours,
  gridPosition,
  MONTH_CHIPS,
  zonedTime,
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
};

const HOUR_PX = 48;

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
  const content = (
    <>
      <Icon className="size-3.5 shrink-0" aria-hidden />
      {time ? <span className="shrink-0 font-mono tabular-nums">{time}</span> : null}
      <span className="truncate">{item.title}</span>
      <span className="sr-only">
        {' '}
        ({sourceLabel}
        {item.readOnly && item.source === 'event' ? `, ${translate(locale, 'calendar.ui.readOnly')}` : ''})
      </span>
      {item.readOnly && item.source === 'event' ? <LockIcon className="size-3 shrink-0 opacity-60" aria-hidden /> : null}
    </>
  );
  const classes = cn(
    'flex w-full min-w-0 items-center gap-1 rounded-md border px-1.5 text-left text-xs font-medium hover:brightness-95 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring',
    compact ? 'min-h-6 py-0.5' : 'min-h-11 py-1.5 sm:min-h-8',
    colors.chip,
    className
  );
  if (item.source === 'event') {
    return (
      <button type="button" className={classes} style={style} onClick={() => onOpenEvent(item)} data-testid={`cal-event-${item.id}`} title={item.title}>
        {content}
      </button>
    );
  }
  return (
    <Link href={item.link} className={classes} style={style} data-testid={`cal-event-${item.id}`} title={item.title}>
      {content}
    </Link>
  );
}

export function MonthView({ locale, today, days, byDay, onOpenEvent, onCreateAt, focusMonth, onShowDay }: ViewCommonProps & { focusMonth: string; onShowDay: (day: string) => void }) {
  const weeks = Array.from({ length: days.length / 7 }, (_, index) => days.slice(index * 7, index * 7 + 7));
  const monthLabel = new Intl.DateTimeFormat(intl(locale), { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(dayDate(`${focusMonth}-01`));
  return (
    <div role="grid" aria-label={monthLabel} className="overflow-hidden rounded-xl border bg-card" data-testid="cal-month">
      <div role="row" className="grid grid-cols-7 border-b bg-muted/40">
        {weeks[0].map((day) => (
          <div role="columnheader" key={day} className="px-1 py-1.5 text-center text-xs font-semibold text-muted-foreground">
            <span aria-hidden>{dayLabel(locale, day, { weekday: 'short' })}</span>
            <span className="sr-only">{dayLabel(locale, day, { weekday: 'long' })}</span>
          </div>
        ))}
      </div>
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
  );
}

export function TimeGridView({ locale, today, days, byDay, onOpenEvent, onCreateAt }: ViewCommonProps) {
  const hours = gridHours();
  const columns = { gridTemplateColumns: `3.5rem repeat(${days.length}, minmax(0, 1fr))` };
  return (
    <div className="overflow-hidden rounded-xl border bg-card" data-testid="cal-timegrid">
      <div role="grid" aria-label={days.length === 1 ? dayLabel(locale, days[0]) : `${dayLabel(locale, days[0])} – ${dayLabel(locale, days[days.length - 1])}`}>
        <div role="row" className="grid border-b bg-muted/40" style={columns}>
          <div role="columnheader" className="px-1 py-1.5 text-xs text-muted-foreground">
            <span className="sr-only">{translate(locale, 'calendar.ui.allDay')}</span>
          </div>
          {days.map((day) => (
            <div role="columnheader" key={day} className={cn('px-1 py-1.5 text-center text-xs font-semibold', day === today && 'text-primary')}>
              {dayLabel(locale, day, { weekday: 'short', day: 'numeric' })}
            </div>
          ))}
        </div>
        <div role="row" className="grid border-b" style={columns}>
          <div role="rowheader" className="px-1 py-1 text-[11px] text-muted-foreground">
            {translate(locale, 'calendar.ui.allDay')}
          </div>
          {days.map((day) => {
            const items = (byDay.get(day) ?? []).filter((item) => item.allDay);
            return (
              <div role="gridcell" key={day} className="min-w-0 border-l">
                <div role="group" aria-label={cellLabel(locale, day, items.length)} className="flex h-full min-w-0 flex-col gap-0.5 p-0.5">
                  {items.map((item) => (
                    <CalendarChip key={`${item.id}-${day}`} item={item} locale={locale} onOpenEvent={onOpenEvent} compact />
                  ))}
                </div>
              </div>
            );
          })}
        </div>
        <div role="rowgroup" className="max-h-[32rem] overflow-y-auto">
          <div role="row" className="grid" style={columns}>
            <div role="rowheader" className="relative" style={{ height: hours.length * HOUR_PX }}>
              {hours.map((hour, index) => (
                <span key={hour} className="absolute right-1 text-[11px] text-muted-foreground tabular-nums" style={{ top: index * HOUR_PX - 1 }}>
                  {String(hour).padStart(2, '0')}:00
                </span>
              ))}
            </div>
            {days.map((day) => {
              const timed = (byDay.get(day) ?? []).filter((item) => !item.allDay);
              return (
                <div role="gridcell" key={day} className="border-l">
                <div role="group" aria-label={cellLabel(locale, day, timed.length)} className="relative" style={{ height: hours.length * HOUR_PX }}>
                    {hours.map((hour, index) => {
                      const time = `${String(hour).padStart(2, '0')}:00`;
                      return onCreateAt ? (
                        <button
                          key={hour}
                          type="button"
                          tabIndex={-1}
                          aria-label={translate(locale, 'calendar.ui.createAt', { date: dayLabel(locale, day), time })}
                          className="absolute inset-x-0 border-t border-dashed border-border/60 hover:bg-muted/40"
                          style={{ top: index * HOUR_PX, height: HOUR_PX }}
                          onClick={() => onCreateAt(day, time)}
                          data-testid={`cal-slot-${day}-${hour}`}
                        />
                      ) : (
                        <div key={hour} className="absolute inset-x-0 border-t border-dashed border-border/60" style={{ top: index * HOUR_PX, height: HOUR_PX }} />
                      );
                    })}
                    {timed.map((item, index) => {
                      const position = gridPosition(item, day);
                      if (!position) return null;
                      return (
                        <CalendarChip
                          key={`${item.id}-${day}`}
                          item={item}
                          locale={locale}
                          onOpenEvent={onOpenEvent}
                          compact
                          className="absolute items-start overflow-hidden"
                          style={{
                            top: position.top * HOUR_PX + 1,
                            height: position.height * HOUR_PX - 2,
                            left: `${2 + (index % 3) * 6}%`,
                            right: '2%',
                          }}
                        />
                      );
                    })}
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
            <h2 className={cn('mb-1.5 text-sm font-semibold capitalize', day === today && 'text-primary')}>{dayLabel(locale, day, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</h2>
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
