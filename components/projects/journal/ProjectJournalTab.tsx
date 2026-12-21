"use client";

import { useMemo, useState } from "react";

import {
  CalendarDaysIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  FileDownIcon,
  ImageIcon,
  ListIcon,
  PlusIcon,
  TriangleAlertIcon,
  UsersIcon,
} from "lucide-react";

import { DailyReportPanel } from "@/components/projects/journal/DailyReportPanel";
import {
  StatusBadge,
  WeatherIcon,
  journalT,
  monthLabel,
  shortDay,
  weekdayNames,
} from "@/components/projects/journal/journal-shared";
import { useLocale } from "@/components/providers/locale-provider";
import { Button } from "@/components/ui/button";
import EmptyState from "@/components/ui/EmptyState";
import ErrorMessage from "@/components/ui/ErrorMessage";
import { Skeleton } from "@/components/ui/skeleton";
import { apiMessageText } from "@/hooks/business-query";
import { useAuthMe } from "@/hooks/useAuthMe";
import {
  dailyReportRangePdfUrl,
  useDailyReports,
  useRefreshDailyReports,
  type DailyReportItem,
} from "@/hooks/useDailyReports";
import { businessToday } from "@/lib/calendar/view";
import {
  daysOfMonth,
  isFutureDay,
  monthBounds,
  monthLeadingBlanks,
  monthOf,
  reportWorkItemLabel,
  shiftMonth,
  temperatureText,
} from "@/lib/daily-reports/helpers";
import type { TranslationLocale } from "@/lib/i18n/messages";
import { translatePlural } from "@/lib/i18n/plural";
import { hasModuleActionAccess } from "@/lib/route-access";
import { cn } from "@/lib/utils";

type UserOption = { _id: string; name: string };
type View = "list" | "calendar";

/**
 * Site journal (« Journal de chantier ») tab of a project: the month's daily reports as a list (default on phones) or a
 * calendar, each with its weather icon, headcount and a problem indicator; « Today's report » opens today's form (the
 * same day's report when it exists: one report per day). Month PDF of the visible month. Permissions: progress
 * (view to read, create to write, manage to unlock).
 */
export function ProjectJournalTab({
  projectId,
  users,
  locked = false,
}: {
  projectId: string;
  users: UserOption[] | null;
  /** A cancelled chantier (client report I4): reports stay readable, no new one. */
  locked?: boolean;
}) {
  const { locale } = useLocale();
  const t = journalT(locale);
  const { user } = useAuthMe();
  const canWrite = !locked && hasModuleActionAccess({
    role: user?.role,
    modulePermissions: user?.modulePermissions,
    moduleKey: "progress",
    action: "create",
  });
  const today = businessToday();
  const [month, setMonth] = useState(monthOf(today));
  const [view, setView] = useState<View>("list");
  const [openDay, setOpenDay] = useState<string | null>(null);
  const { items, isLoading, error, mutate } = useDailyReports(projectId, month);
  const refresh = useRefreshDailyReports(projectId);
  const byDay = useMemo(
    () => new Map((items ?? []).map((item) => [item.date, item])),
    [items],
  );
  const bounds = monthBounds(month);

  const open = (day: string) => {
    if (!byDay.has(day) && (!canWrite || isFutureDay(day, today))) return;
    setOpenDay(day);
  };

  return (
    <div className="space-y-4" data-testid="project-journal-tab">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-0.5">
          <h2 className="font-heading text-lg font-semibold">
            {t("ui.title")}
          </h2>
          <p className="text-sm text-muted-foreground">{t("ui.description")}</p>
        </div>
        {canWrite ? (
          <Button
            type="button"
            className="min-h-11"
            onClick={() => setOpenDay(today)}
            data-testid="daily-report-today"
          >
            <PlusIcon className="size-4" aria-hidden />
            {t("ui.today")}
          </Button>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="size-10"
            aria-label={t("ui.previousMonth")}
            onClick={() => setMonth((value) => shiftMonth(value, -1))}
            data-testid="journal-prev-month"
          >
            <ChevronLeftIcon className="size-4" aria-hidden />
          </Button>
          <span
            className="min-w-36 text-center text-sm font-medium"
            aria-live="polite"
            data-testid="journal-month"
          >
            {monthLabel(locale, month)}
          </span>
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="size-10"
            aria-label={t("ui.nextMonth")}
            disabled={month >= monthOf(today)}
            onClick={() => setMonth((value) => shiftMonth(value, 1))}
            data-testid="journal-next-month"
          >
            <ChevronRightIcon className="size-4" aria-hidden />
          </Button>
        </div>
        <div className="flex items-center gap-2">
          <div
            role="group"
            aria-label={t("ui.viewLabel")}
            className="flex rounded-lg border bg-muted p-0.5"
          >
            {(["list", "calendar"] as const).map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={view === value}
                onClick={() => setView(value)}
                className={cn(
                  "flex min-h-9 items-center gap-1 rounded-md px-2.5 text-sm focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
                  view === value
                    ? "bg-background shadow-sm"
                    : "text-muted-foreground",
                )}
                data-testid={`journal-view-${value}`}
              >
                {value === "list" ? (
                  <ListIcon className="size-4" aria-hidden />
                ) : (
                  <CalendarDaysIcon className="size-4" aria-hidden />
                )}
                {value === "list" ? t("ui.viewList") : t("ui.viewCalendar")}
              </button>
            ))}
          </div>
          {bounds && (items?.length ?? 0) > 0 ? (
            <Button type="button" variant="outline" className="min-h-9" asChild>
              <a
                href={dailyReportRangePdfUrl(projectId, bounds.from, bounds.to)}
                target="_blank"
                rel="noopener"
                data-testid="journal-month-pdf"
              >
                <FileDownIcon className="size-4" aria-hidden />
                {t("ui.monthPdf")}
              </a>
            </Button>
          ) : null}
        </div>
      </div>

      {error && !items ? (
        <div className="space-y-2">
          <ErrorMessage
            message={apiMessageText(
              locale,
              error.message,
              "dailyReports.ui.loadFailed",
            )}
          />
          <Button type="button" variant="outline" onClick={() => void mutate()}>
            {t("ui.retry")}
          </Button>
        </div>
      ) : isLoading && !items ? (
        <Skeleton className="h-48 w-full" aria-label={t("ui.loading")} />
      ) : view === "calendar" ? (
        <MonthGrid
          month={month}
          today={today}
          byDay={byDay}
          locale={locale}
          canWrite={canWrite}
          onOpen={open}
        />
      ) : (items?.length ?? 0) === 0 ? (
        <EmptyState
          message={`${t("ui.empty")} ${canWrite ? t("ui.emptyHint") : ""}`.trim()}
        />
      ) : (
        <ul className="space-y-2" data-testid="journal-list">
          {(items ?? []).map((item) => (
            <li key={item._id}>
              <ReportCard
                item={item}
                locale={locale}
                onOpen={() => setOpenDay(item.date)}
              />
            </li>
          ))}
        </ul>
      )}

      <DailyReportPanel
        projectId={projectId}
        day={openDay}
        canWrite={canWrite}
        isFuture={openDay ? isFutureDay(openDay, today) : false}
        users={users}
        onOpenChange={(value) => (value ? null : setOpenDay(null))}
        onChanged={() => void refresh()}
      />
    </div>
  );
}

function Indicators({
  item,
  locale,
  compact = false,
}: {
  item: DailyReportItem;
  locale: TranslationLocale;
  compact?: boolean;
}) {
  const t = journalT(locale);
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
      <span
        className="inline-flex items-center gap-1"
        title={t("ui.staffCount", { count: item.staffCount.total })}
      >
        <UsersIcon className="size-3.5" aria-hidden />
        {compact
          ? item.staffCount.total
          : t("ui.staffCount", { count: item.staffCount.total })}
      </span>
      {/* Client report 17 Dec 2026 I13/R27: linked photos + the project's photos of that day. */}
      {!compact && item.photoCount > 0 ? (
        <span className="inline-flex items-center gap-1">
          <ImageIcon className="size-3.5" aria-hidden />
          {translatePlural(locale, "dailyReports.ui.photosCount", item.photoCount)}
        </span>
      ) : null}
      {item.hasProblems ? (
        <span
          className="inline-flex items-center gap-1 font-medium text-amber-700 dark:text-amber-400"
          data-testid="journal-problem"
        >
          <TriangleAlertIcon
            className="size-3.5"
            aria-hidden={!compact}
            aria-label={compact ? t("ui.problem") : undefined}
            role={compact ? "img" : undefined}
          />
          {compact
            ? null
            : item.problems?.trim()
              ? t("ui.problem")
              : t("ui.stoppage")}
        </span>
      ) : null}
    </span>
  );
}

function ReportCard({
  item,
  locale,
  onOpen,
}: {
  item: DailyReportItem;
  locale: TranslationLocale;
  onOpen: () => void;
}) {
  const t = journalT(locale);
  const temperature = temperatureText(
    item.weather.temperatureMin,
    item.weather.temperatureMax,
    locale,
  );
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex w-full items-start gap-3 rounded-lg border bg-card p-3 text-left hover:bg-accent/50 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
      data-testid={`journal-item-${item.date}`}
    >
      <span className="flex w-12 shrink-0 flex-col items-center gap-1 pt-0.5">
        <WeatherIcon
          condition={item.weather.condition}
          locale={locale}
          className="size-6 text-sky-700 dark:text-sky-400"
        />
        {temperature ? (
          <span className="text-[11px] text-muted-foreground">
            {temperature}
          </span>
        ) : null}
      </span>
      <span className="min-w-0 flex-1 space-y-1">
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-medium capitalize">
            {shortDay(locale, item.date)}
          </span>
          <StatusBadge status={item.status} locale={locale} />
        </span>
        {item.workDone ? (
          <span className="line-clamp-2 block text-sm text-muted-foreground">
            {item.workDone}
          </span>
        ) : item.workItems.length > 0 ? (
          // Browser re-test 22 Dec 2026: the quote lines recorded that day, with their quantities.
          <span className="line-clamp-2 block text-sm text-muted-foreground">
            {item.workItems
              .map((workItem) =>
                reportWorkItemLabel(workItem, item.progressLines, {
                  locale,
                  doneLabel: t("form.progressCompleted"),
                }),
              )
              .join(" ; ")}
          </span>
        ) : (
          <span className="block text-sm text-muted-foreground italic">
            {t("ui.nothing")}
          </span>
        )}
        <Indicators item={item} locale={locale} />
      </span>
    </button>
  );
}

function MonthGrid({
  month,
  today,
  byDay,
  locale,
  canWrite,
  onOpen,
}: {
  month: string;
  today: string;
  byDay: Map<string, DailyReportItem>;
  locale: TranslationLocale;
  canWrite: boolean;
  onOpen: (day: string) => void;
}) {
  const t = journalT(locale);
  const days = daysOfMonth(month);
  const blanks = monthLeadingBlanks(month);
  return (
    <section
      aria-label={t("ui.calendarLabel")}
      className="rounded-lg border p-1.5"
      data-testid="journal-calendar"
    >
      <div aria-hidden className="grid grid-cols-7 gap-1 pb-1">
        {weekdayNames(locale).map((name) => (
          <span
            key={name}
            className="text-center text-[11px] font-medium text-muted-foreground uppercase"
          >
            {name}
          </span>
        ))}
      </div>
      <ol className="grid grid-cols-7 gap-1">
        {Array.from({ length: blanks }, (_, index) => (
          <li key={`blank-${index}`} aria-hidden />
        ))}
        {days.map((day) => {
          const item = byDay.get(day);
          const future = isFutureDay(day, today);
          const disabled = !item && (future || !canWrite);
          const summary = item
            ? [
                item.weather.condition
                  ? t(`weather.${item.weather.condition}`)
                  : null,
                t("ui.staffCount", { count: item.staffCount.total }),
                item.hasProblems ? t("ui.problem") : null,
                t(`status.${item.status}`),
              ]
                .filter(Boolean)
                .join(", ")
            : t("ui.noReport");
          return (
            <li key={day}>
              <button
                type="button"
                disabled={disabled}
                onClick={() => onOpen(day)}
                aria-label={t("ui.dayCell", {
                  date: shortDay(locale, day),
                  summary,
                })}
                className={cn(
                  "flex min-h-16 w-full flex-col items-center gap-0.5 rounded-md border p-1 text-xs focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none sm:min-h-20",
                  item
                    ? item.status === "validated"
                      ? "border-primary/40 bg-primary/5"
                      : "bg-card"
                    : "border-dashed",
                  day === today && "ring-2 ring-primary/60",
                  disabled ? "cursor-default opacity-40" : "hover:bg-accent/60",
                )}
                data-testid={`journal-day-${day}`}
              >
                <span className="font-medium">{Number(day.slice(8, 10))}</span>
                {item ? (
                  <>
                    <WeatherIcon
                      condition={item.weather.condition}
                      locale={locale}
                      decorative
                      className="text-sky-700 dark:text-sky-400"
                    />
                    <Indicators item={item} locale={locale} compact />
                  </>
                ) : null}
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
