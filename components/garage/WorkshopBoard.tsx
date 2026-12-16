'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useMemo } from 'react';

import { CalendarClockIcon, ChevronLeftIcon, ChevronRightIcon, WrenchIcon } from 'lucide-react';

import { PriorityBadge } from '@/components/garage/RepairOrderSummary';
import { ProjectStatusBadge } from '@/components/projects/ProjectStatusBadge';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Skeleton } from '@/components/ui/skeleton';
import { useWorkshopBoard, type BoardAppointment, type BoardOrder } from '@/hooks/useWorkshop';
import { addDaysLocal, BOARD_DAYS, boardDays, boardLanes, businessDayStart, businessTodayParam, dayParam, itemsOnDay, laneOf, parseDayParam, spansDays, weekStart } from '@/lib/garage/board';
import { translate } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';
import { BUSINESS_TIME_ZONE } from '@/lib/business-center/format';

/**
 * Garage sector (§5): the workshop board. Rows = bays / lifts / workstations (+ "no resource"), columns = the 7 days of
 * the week (?week=yyyy-mm-dd, Monday). Each cell lists the repair orders in the workshop that day (number, plate,
 * customer, priority, step → the order) and the appointments (time, title, plate). Scrolls horizontally on phones.
 */
export function WorkshopBoard() {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `garage.board.${key}`, vars);
  const router = useRouter();
  const searchParams = useSearchParams();
  const start = useMemo(() => weekStart(parseDayParam(searchParams.get('week') ?? businessTodayParam())!), [searchParams]);
  const days = useMemo(() => boardDays(start), [start]);
  const range = useMemo(() => ({ from: businessDayStart(start).toISOString(), to: businessDayStart(addDaysLocal(start, BOARD_DAYS)).toISOString() }), [start]);
  const { board, isLoading, error, mutate } = useWorkshopBoard(range);
  const dateLocale = locale === 'fr' ? 'fr-FR' : 'en-GB';
  const today = businessTodayParam();

  const goTo = (date: Date) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set('week', dayParam(weekStart(date)));
    router.replace(`?${params.toString()}`, { scroll: false });
  };

  const lanes = board ? boardLanes(board.resources, [...board.orders, ...board.appointments]) : [];
  const nothing = board && board.orders.length === 0 && board.appointments.length === 0;

  return (
    <div className="space-y-4" data-testid="workshop-board">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <h1 className="font-heading text-2xl font-semibold tracking-tight">{t('title')}</h1>
          <p className="text-sm text-muted-foreground">{t('subtitle')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" size="icon" className="size-11" aria-label={t('previousWeek')} onClick={() => goTo(addDaysLocal(start, -7))}>
            <ChevronLeftIcon className="size-4" aria-hidden />
          </Button>
          <Button type="button" variant="outline" className="min-h-11" onClick={() => goTo(new Date())}>
            {t('thisWeek')}
          </Button>
          <Button type="button" variant="outline" size="icon" className="size-11" aria-label={t('nextWeek')} onClick={() => goTo(addDaysLocal(start, 7))}>
            <ChevronRightIcon className="size-4" aria-hidden />
          </Button>
          <span className="text-sm font-medium" data-testid="workshop-board-week">
            {t('week', { date: start.toLocaleDateString(dateLocale, { day: 'numeric', month: 'long', year: 'numeric' }) })}
          </span>
          <Button asChild variant="ghost" className="min-h-11">
            <Link href="/planning">{t('openPlanning')}</Link>
          </Button>
        </div>
      </header>

      {error && !board ? (
        <div className="space-y-2">
          <ErrorMessage message={t('loadFailed')} />
          <Button type="button" variant="outline" className="min-h-11" onClick={() => void mutate()}>
            {t('retry')}
          </Button>
        </div>
      ) : isLoading && !board ? (
        <Skeleton className="h-80 w-full rounded-xl" />
      ) : board ? (
        <>
          {board.resources.length === 0 ? (
            <p className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground" data-testid="workshop-board-no-resources">
              {t('noResources')}{' '}
              <Link href="/settings/workshop" className="font-medium text-primary underline-offset-2 hover:underline">
                {t('settingsLink')}
              </Link>
            </p>
          ) : null}
          {nothing ? <p className="text-sm text-muted-foreground">{t('empty')}</p> : null}
          {lanes.length > 0 ? (
            <div className="overflow-x-auto rounded-xl border">
              <table className="w-full min-w-[960px] table-fixed border-collapse text-sm">
                <caption className="sr-only">{t('legend')}</caption>
                <thead>
                  <tr className="bg-muted/50">
                    <th scope="col" className="sticky left-0 z-10 w-40 bg-muted/80 p-2 text-left font-medium">
                      {t('resource')}
                    </th>
                    {days.map((day) => (
                      <th key={dayParam(day)} scope="col" className={cn('p-2 text-left font-medium', dayParam(day) === today && 'text-primary')}>
                        {/* A board day is a calendar day (local Date): format it as is, never through a time zone. */}
                        {day.toLocaleDateString(dateLocale, { weekday: 'short', day: 'numeric', month: 'short' })}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {lanes.map((lane) => {
                    const orders = board.orders.filter((order) => laneOf(order) === lane.key);
                    const appointments = board.appointments.filter((appointment) => laneOf(appointment) === lane.key);
                    return (
                      <tr key={lane.key} className="border-t align-top" data-testid={`workshop-lane-${lane.key}`}>
                        <th scope="row" className="sticky left-0 z-10 bg-background p-2 text-left font-medium">
                          {lane.resource ? (
                            <span className="flex flex-col">
                              <span className="break-words">{lane.resource.name}</span>
                              <span className="text-xs font-normal text-muted-foreground">{translate(locale, `garage.resources.kinds.${lane.resource.kind}`)}</span>
                            </span>
                          ) : (
                            <span className="text-muted-foreground">{t('unassigned')}</span>
                          )}
                        </th>
                        {days.map((day) => (
                          <td key={dayParam(day)} className={cn('space-y-1.5 p-1.5', dayParam(day) === today && 'bg-primary/5')}>
                            {itemsOnDay(orders, day).map((order) => (
                              <OrderChip key={order._id} order={order} dateLocale={dateLocale} until={(date) => t('until', { date })} />
                            ))}
                            {itemsOnDay(appointments, day).map((appointment) => (
                              <AppointmentChip key={appointment._id} appointment={appointment} dateLocale={dateLocale} label={t('appointment')} />
                            ))}
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

function OrderChip({ order, dateLocale, until }: { order: BoardOrder; dateLocale: string; until: (date: string) => string }) {
  return (
    <Link
      href={`/projects/${order._id}`}
      className="block rounded-md border border-l-4 border-l-primary bg-card p-1.5 text-xs shadow-xs transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
      data-testid="workshop-board-order"
    >
      <span className="flex items-center gap-1 font-semibold">
        <WrenchIcon className="size-3 shrink-0" aria-hidden />
        <span className="truncate">
          {order.number}
          {order.plate ? ` · ${order.plate}` : ''}
        </span>
      </span>
      {order.clientName ? <span className="block truncate text-muted-foreground">{order.clientName}</span> : null}
      <span className="mt-1 flex flex-wrap items-center gap-1">
        {order.priority !== 'normal' ? <PriorityBadge priority={order.priority} /> : null}
        <ProjectStatusBadge status={order.status} step={order.step} className="text-[10px]" />
      </span>
      {spansDays(order) ? <span className="mt-0.5 block text-[11px] text-muted-foreground">{until(new Date(order.end).toLocaleDateString(dateLocale, { day: 'numeric', month: 'short', timeZone: BUSINESS_TIME_ZONE }))}</span> : null}
    </Link>
  );
}

function AppointmentChip({ appointment, dateLocale, label }: { appointment: BoardAppointment; dateLocale: string; label: string }) {
  const time = `${new Date(appointment.start).toLocaleTimeString(dateLocale, { hour: '2-digit', minute: '2-digit', timeZone: BUSINESS_TIME_ZONE })}–${new Date(appointment.end).toLocaleTimeString(dateLocale, { hour: '2-digit', minute: '2-digit', timeZone: BUSINESS_TIME_ZONE })}`;
  const body = (
    <>
      <span className="flex items-center gap-1 font-medium">
        <CalendarClockIcon className="size-3 shrink-0" aria-hidden />
        <span className="sr-only">{label}</span>
        <span className="truncate">{time}</span>
      </span>
      <span className="block truncate">{appointment.interventionType || appointment.title}</span>
      {appointment.plate ? <span className="block truncate text-muted-foreground">{appointment.plate}</span> : null}
    </>
  );
  const className = 'block rounded-md border border-dashed bg-muted/40 p-1.5 text-xs';
  return appointment.projectId ? (
    <Link href={`/projects/${appointment.projectId}`} className={cn(className, 'hover:bg-accent')} data-testid="workshop-board-appointment">
      {body}
    </Link>
  ) : (
    <div className={className} data-testid="workshop-board-appointment">
      {body}
    </div>
  );
}
