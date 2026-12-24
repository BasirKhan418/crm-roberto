'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

import { ChevronLeftIcon, ChevronRightIcon, PlusIcon, RssIcon, UsersIcon } from 'lucide-react';

import { AppointmentForm, type AppointmentDraft } from '@/components/calendar/AppointmentForm';
import { AgendaView, dayLabel, MonthView, TimeGridView } from '@/components/calendar/CalendarViews';
import { colorClasses, filterColor, filterInMode, filterOfSource, SOURCE_FILTERS, SOURCE_ICON, sourceLabelKey, type SourceFilter } from '@/components/calendar/source-style';
import { InternalEventForm, type InternalEventDraft } from '@/components/calendar/InternalEventForm';
import { SubscribeDialog } from '@/components/calendar/SubscribeDialog';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Skeleton } from '@/components/ui/skeleton';
import { replaceQueryParam } from '@/hooks/business-query';
import { prefetchCalendar, useCalendar, type CalendarFeedItem } from '@/hooks/useCalendar';
import { useCompanyUsers } from '@/hooks/useCompanyUsers';
import { useProjects, openProjects } from '@/hooks/useProjects';
import { usePlanningSettings, useTeams } from '@/hooks/usePlanningSettings';
import { useTaskAssignees } from '@/hooks/useTasks';
import { AGENDA_MODES, sourcesOfMode, type AgendaMode } from '@/lib/calendar/feed-rules';
import {
  businessToday,
  dayDate,
  fetchRange,
  isCalendarView,
  isDayString,
  itemsByDay,
  shiftAnchor,
  visibleDays,
  type CalendarView,
} from '@/lib/calendar/view';
import { translate } from '@/lib/i18n/messages';
import { INTERNAL_CATEGORY_DEFAULTS, isBuiltInCategory } from '@/lib/planning/resources';
import { cn } from '@/lib/utils';

const HIDDEN_SOURCES_KEY = 'crm.calendar.hiddenSources.v1';
const MODE_KEY = 'crm.calendar.mode.v1';
const HIDDEN_CATEGORIES_KEY = 'crm.calendar.hiddenCategories.v1';
const MOBILE_QUERY = '(max-width: 639px)';

function readHidden(): SourceFilter[] {
  try {
    const raw = window.localStorage.getItem(HIDDEN_SOURCES_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed) ? parsed.filter((value): value is SourceFilter => (SOURCE_FILTERS as readonly string[]).includes(String(value))) : [];
  } catch {
    return [];
  }
}

function readMode(): AgendaMode {
  try {
    const raw = window.localStorage.getItem(MODE_KEY);
    return (AGENDA_MODES as readonly string[]).includes(String(raw)) ? (raw as AgendaMode) : 'general';
  } catch {
    return 'general';
  }
}

function readHiddenCategories(): string[] {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(HIDDEN_CATEGORIES_KEY) ?? '[]') as unknown;
    return Array.isArray(parsed) ? parsed.map(String).slice(0, 50) : [];
  } catch {
    return [];
  }
}

function store(key: string, value: unknown) {
  try {
    window.localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value));
  } catch {
    // Storage unavailable: the choice still applies for this visit.
  }
}

export type CalendarPermissions = {
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  /** calendar:manage or a role that sees every event (administrator, manager). */
  canFilterUsers: boolean;
  canViewUsers: boolean;
  canViewTasks: boolean;
  canViewClients: boolean;
  canViewProjects: boolean;
};

/**
 * M03/F4: month / week / day / agenda calendar (dayjs-free CSS grid), source chips, user filter, appointment
 * panel and the ICS subscription dialog. Used by /calendar and, with `projectId` (M03-D59), by the project tab.
 * View and anchor day live in the query string (`?view=&date=`, D57) on the calendar page only.
 */
export function CalendarWorkspace({
  permissions,
  projectId = null,
  syncQuery = false,
  initialView = null,
  initialDate = null,
  openEventId = null,
  testScope = 'cal',
  mode: controlledMode,
}: {
  permissions: CalendarPermissions;
  projectId?: string | null;
  syncQuery?: boolean;
  initialView?: string | null;
  initialDate?: string | null;
  openEventId?: string | null;
  testScope?: string;
  /** Set by the Agenda page tabs (General / Internal / Show all): the in-panel switch is then hidden. */
  mode?: AgendaMode;
}) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `calendar.ui.${key}`, vars);
  const today = businessToday();
  // Mounted client-side only (after the auth check), so reading the viewport and storage here is hydration-safe.
  // Agenda by default below 640 px when no view was requested; hidden sources are a per-browser preference.
  const [view, setView] = useState<CalendarView>(() =>
    isCalendarView(initialView) ? initialView : typeof window !== 'undefined' && window.matchMedia(MOBILE_QUERY).matches ? 'agenda' : 'month'
  );
  const [anchor, setAnchor] = useState<string>(() => (isDayString(initialDate) ? initialDate : today));
  const [hidden, setHidden] = useState<SourceFilter[]>(() => (typeof window !== 'undefined' ? readHidden() : []));
  const [userId, setUserId] = useState<string>('');
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<CalendarFeedItem | null>(null);
  const [draft, setDraft] = useState<AppointmentDraft | null>(null);
  const [subscribeOpen, setSubscribeOpen] = useState(false);
  const [dismissedEventId, setDismissedEventId] = useState<string | null>(null);
  // Universal Planning spec §3: General / Internal / Show all (per browser). The project tab stays General.
  const [storedMode, setMode] = useState<AgendaMode>(() => (projectId ? 'general' : typeof window !== 'undefined' ? readMode() : 'general'));
  const mode: AgendaMode = projectId ? 'general' : (controlledMode ?? storedMode);
  const [hiddenCategories, setHiddenCategories] = useState<string[]>(() => (typeof window !== 'undefined' ? readHiddenCategories() : []));
  const [internalDraft, setInternalDraft] = useState<InternalEventDraft | null>(null);
  const internalMode = mode !== 'general';
  const { teams } = useTeams(internalMode && !projectId);
  const { settings: planningSettings } = usePlanningSettings(internalMode && !projectId);
  const customCategories = planningSettings?.agenda.customCategories ?? [];

  const { users: companyUsers } = useCompanyUsers(permissions.canViewUsers);
  const assignees = useTaskAssignees(!permissions.canViewUsers && permissions.canViewTasks);
  const users = companyUsers ?? assignees ?? null;
  const { projects } = useProjects({ limit: 100, sortBy: 'number', sortOrder: 'desc' }, permissions.canViewProjects);

  const range = fetchRange(view, anchor);
  // locale in the key: deadline titles are translated by the server, so a language switch refetches them (QA group 1).
  const sources = projectId ? undefined : sourcesOfMode(mode);
  const query = { ...range, sources: mode === 'general' ? undefined : sources, userId: permissions.canFilterUsers && userId ? userId : null, projectId, locale };
  const { items, sources: allowedSources, isLoading, error, mutate } = useCalendar(query);

  // Warm the next period (M03 §6 F4).
  const nextAnchor = shiftAnchor(view, anchor, 1);
  useEffect(() => {
    prefetchCalendar({ ...fetchRange(view, nextAnchor), sources: query.sources, userId: query.userId, projectId, locale });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- query.sources follows `mode`
  }, [view, nextAnchor, query.userId, projectId, locale, mode]);

  const days = useMemo(() => visibleDays(view, anchor), [view, anchor]);
  const visibleItems = useMemo(
    () =>
      items.filter(
        (item) =>
          filterInMode(filterOfSource(item.source), mode) &&
          !hidden.includes(filterOfSource(item.source)) &&
          !(item.source === 'internal_event' && hiddenCategories.includes(String((item as { category?: string }).category ?? 'other')))
      ),
    [items, hidden, hiddenCategories, mode]
  );
  // Category chips (Internal / Show all): the categories present in the period, built-in first.
  const categoriesInRange = useMemo(() => {
    const keys = new Set(items.filter((item) => item.source === 'internal_event').map((item) => String((item as { category?: string }).category ?? 'other')));
    return [...keys].sort((a, b) => Number(isBuiltInCategory(b)) - Number(isBuiltInCategory(a)) || a.localeCompare(b));
  }, [items]);
  const byDay = useMemo(() => itemsByDay(visibleItems, days), [visibleItems, days]);
  const availableFilters = SOURCE_FILTERS.filter(
    (filter) =>
      filterInMode(filter, mode) && (filter === 'project' ? allowedSources.includes('project_start') || allowedSources.includes('project_end') : allowedSources.includes(filter))
  );

  // Deep link `?event=<id>` (calendar item links, reminder notifications) opens the appointment once loaded.
  const deepLinkItem =
    openEventId && dismissedEventId !== openEventId ? (items.find((item) => (item.source === 'event' || item.source === 'internal_event') && item.recordId === openEventId) ?? null) : null;
  const panelOpen = formOpen || Boolean(deepLinkItem);
  const panelItem = formOpen ? editing : deepLinkItem;
  const internalPanel = Boolean(internalDraft) || panelItem?.source === 'internal_event';

  function changeMode(next: AgendaMode) {
    setMode(next);
    store(MODE_KEY, next);
  }

  function toggleCategory(category: string) {
    const next = hiddenCategories.includes(category) ? hiddenCategories.filter((value) => value !== category) : [...hiddenCategories, category];
    setHiddenCategories(next);
    store(HIDDEN_CATEGORIES_KEY, next);
  }

  function openCreateInternal(day: string, time: string | null) {
    setEditing(null);
    setDraft(null);
    setInternalDraft({ day, time });
    setFormOpen(true);
  }

  const categoryLabel = (key: string) =>
    isBuiltInCategory(key) ? translate(locale, `agenda.ui.categories.${key}`) : (customCategories.find((row) => row.key === key)?.label ?? key);
  const categoryColor = (key: string) => (isBuiltInCategory(key) ? INTERNAL_CATEGORY_DEFAULTS[key].color : (customCategories.find((row) => row.key === key)?.color ?? 'slate'));

  function update(nextView: CalendarView, nextAnchor: string) {
    setView(nextView);
    setAnchor(nextAnchor);
    if (syncQuery) {
      replaceQueryParam('view', nextView);
      replaceQueryParam('date', nextAnchor === today ? null : nextAnchor);
    }
  }

  function toggleFilter(filter: SourceFilter) {
    const next = hidden.includes(filter) ? hidden.filter((value) => value !== filter) : [...hidden, filter];
    setHidden(next);
    try {
      window.localStorage.setItem(HIDDEN_SOURCES_KEY, JSON.stringify(next));
    } catch {
      // Storage unavailable: the filter still applies for this visit.
    }
  }

  function openCreate(day: string, time: string | null) {
    if (mode === 'internal') {
      openCreateInternal(day, time);
      return;
    }
    setInternalDraft(null);
    setEditing(null);
    setDraft({ day, time, projectId });
    setFormOpen(true);
  }

  function openEvent(item: CalendarFeedItem) {
    setEditing(item);
    setDraft(null);
    setInternalDraft(null);
    setFormOpen(true);
    if (syncQuery) replaceQueryParam('event', item.recordId);
  }

  const periodLabel = (() => {
    const fmt = (options: Intl.DateTimeFormatOptions, day: string) => new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { ...options, timeZone: 'UTC' }).format(dayDate(day));
    if (view === 'month') return fmt({ month: 'long', year: 'numeric' }, `${anchor.slice(0, 7)}-01`);
    if (view === 'day') return dayLabel(locale, anchor, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    return `${fmt({ day: 'numeric', month: 'short' }, days[0])} – ${fmt({ day: 'numeric', month: 'short', year: 'numeric' }, days[days.length - 1])}`;
  })();

  // Client UX rule « scroll the grid, not the page » (approved mockups): from tablet width up, the grid is capped to the
  // height left under the toolbar and scrolls inside; phones keep the natural page scroll. Not on a project's tab.
  const viewRef = useRef<HTMLDivElement>(null);
  const [fitHeight, setFitHeight] = useState<number | null>(null);
  useEffect(() => {
    if (projectId) return;
    const measure = () => {
      const element = viewRef.current;
      if (!element || window.innerWidth < 768) {
        setFitHeight(null);
        return;
      }
      const top = element.getBoundingClientRect().top + window.scrollY;
      let below = 0;
      for (let parent = element.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
        const style = getComputedStyle(parent);
        below += (parseFloat(style.paddingBottom) || 0) + (parseFloat(style.borderBottomWidth) || 0) + (parseFloat(style.marginBottom) || 0);
      }
      setFitHeight(Math.max(320, Math.floor(window.innerHeight - Math.min(top, 480) - Math.min(below, 96))));
    };
    measure();
    const observer = new ResizeObserver(measure);
    if (viewRef.current?.parentElement) observer.observe(viewRef.current.parentElement);
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [projectId]);

  const common = { locale, today, days, byDay, onOpenEvent: openEvent, onCreateAt: permissions.canCreate ? openCreate : null, fitHeight };

  return (
    <div className="space-y-3" data-testid={`${testScope}-workspace`}>
      {!projectId && controlledMode ? (
        <p className="text-xs text-muted-foreground" data-testid="cal-mode-hint">
          {translate(locale, `agenda.ui.modeHints.${mode}`)}
        </p>
      ) : null}
      {!projectId && !controlledMode ? (
        <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-3">
          <div className="inline-flex max-w-full overflow-x-auto rounded-lg border bg-background p-1" role="group" aria-label={translate(locale, 'agenda.ui.modesLabel')}>
            {AGENDA_MODES.map((value) => (
              <Button
                key={value}
                type="button"
                size="sm"
                variant={mode === value ? 'default' : 'ghost'}
                aria-pressed={mode === value}
                className="min-h-11 sm:min-h-8"
                onClick={() => changeMode(value)}
                data-testid={`cal-mode-${value}`}
              >
                {translate(locale, `agenda.ui.modes.${value}`)}
              </Button>
            ))}
          </div>
          <p className="text-xs text-muted-foreground" data-testid="cal-mode-hint">
            {translate(locale, `agenda.ui.modeHints.${mode}`)}
          </p>
        </div>
      ) : null}
      <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <div className="flex items-center gap-1">
            <Button type="button" variant="outline" size="icon" className="size-11 sm:size-9" aria-label={t('previous')} onClick={() => update(view, shiftAnchor(view, anchor, -1))} data-testid="cal-prev">
              <ChevronLeftIcon className="size-4" aria-hidden />
            </Button>
            <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={() => update(view, today)} data-testid="cal-today">
              {t('today')}
            </Button>
            <Button type="button" variant="outline" size="icon" className="size-11 sm:size-9" aria-label={t('next')} onClick={() => update(view, shiftAnchor(view, anchor, 1))} data-testid="cal-next">
              <ChevronRightIcon className="size-4" aria-hidden />
            </Button>
          </div>
          <h2 className="text-base font-semibold whitespace-nowrap first-letter:uppercase" aria-live="polite" data-testid="cal-period">
            {periodLabel}
          </h2>
        </div>
        <div className="flex flex-wrap items-center gap-2 lg:flex-nowrap lg:justify-end">
          <div className="inline-flex max-w-full overflow-x-auto rounded-lg border bg-background p-1" role="group" aria-label={t('viewLabel')}>
            {(['month', 'week', 'day', 'agenda'] as const).map((value) => (
              <Button
                key={value}
                type="button"
                size="sm"
                variant={view === value ? 'default' : 'ghost'}
                aria-pressed={view === value}
                className="min-h-11 sm:min-h-8"
                onClick={() => update(value, anchor)}
                data-testid={`cal-view-${value}`}
              >
                {t(`views.${value}`)}
              </Button>
            ))}
          </div>
          {permissions.canCreate && mode !== 'internal' ? (
            <Button
              type="button"
              variant={mode === 'all' ? 'outline' : 'default'}
              className="min-h-11 sm:min-h-9"
              onClick={() => {
                setInternalDraft(null);
                setEditing(null);
                setDraft({ day: anchor < today && view !== 'day' ? today : anchor, time: '09:00', projectId });
                setFormOpen(true);
              }}
              data-testid="cal-create"
            >
              <PlusIcon className="size-4" aria-hidden />
              {t('newAppointment')}
            </Button>
          ) : null}
          {permissions.canCreate && internalMode && !projectId ? (
            <Button type="button" className="min-h-11 sm:min-h-9" onClick={() => openCreateInternal(anchor < today && view !== 'day' ? today : anchor, '09:00')} data-testid="cal-create-internal">
              <UsersIcon className="size-4" aria-hidden />
              {translate(locale, 'agenda.ui.newInternal')}
            </Button>
          ) : null}
          {!projectId ? (
            // Icon only below 2xl (the label stays its name and tooltip), so the toolbar keeps one line.
            <Button
              type="button"
              variant="outline"
              className="min-h-11 sm:min-h-9"
              onClick={() => setSubscribeOpen(true)}
              aria-label={t('subscribe.button')}
              title={t('subscribe.button')}
              data-testid="cal-subscribe"
            >
              <RssIcon className="size-4" aria-hidden />
              <span className="lg:sr-only 2xl:not-sr-only">{t('subscribe.button')}</span>
            </Button>
          ) : null}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 sm:gap-1.5">
        <span className="text-xs font-medium text-muted-foreground">{t('sourcesLabel')}</span>
        {availableFilters.map((filter) => {
          const active = !hidden.includes(filter);
          const Icon = SOURCE_ICON[filter];
          const colors = filterColor(filter);
          return (
            <button
              key={filter}
              type="button"
              aria-pressed={active}
              onClick={() => toggleFilter(filter)}
              className={cn(
                'inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition sm:min-h-8 sm:px-2.5',
                active ? colors.chip : 'border-dashed bg-background text-muted-foreground line-through'
              )}
              data-testid={`cal-source-${filter}`}
            >
              <span className={cn('size-2 rounded-full', active ? colors.dot : 'bg-muted-foreground/40')} aria-hidden />
              <Icon className="size-3.5" aria-hidden />
              {translate(locale, sourceLabelKey(filter))}
            </button>
          );
        })}
        {internalMode && categoriesInRange.length > 0 ? (
          // Same line as the sources (one filter line, more room for the grid); it wraps only on narrow screens.
          <div className="flex flex-wrap items-center gap-2 sm:gap-1.5 sm:border-l sm:pl-2" data-testid="cal-categories">
            <span className="text-xs font-medium text-muted-foreground">{translate(locale, 'agenda.ui.categoriesLabel')}</span>
            {categoriesInRange.map((category) => {
              const active = !hiddenCategories.includes(category);
              const colors = colorClasses(categoryColor(category));
              return (
                <button
                  key={category}
                  type="button"
                  aria-pressed={active}
                  onClick={() => toggleCategory(category)}
                  className={cn(
                    'inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition sm:min-h-8 sm:px-2.5',
                    active ? colors.chip : 'border-dashed bg-background text-muted-foreground line-through'
                  )}
                  data-testid={`cal-category-${category}`}
                >
                  <span className={cn('size-2 rounded-full', active ? colors.dot : 'bg-muted-foreground/40')} aria-hidden />
                  {categoryLabel(category)}
                </button>
              );
            })}
          </div>
        ) : null}
        {permissions.canFilterUsers && users && users.length > 0 ? (
          // Compact so it stays on the filter line (more room for the grid); the label remains its accessible name.
          <label className="ml-auto flex items-center gap-2 text-xs font-medium text-muted-foreground">
            <span className="lg:sr-only 2xl:not-sr-only">{t('userFilter')}</span>
            <select
              className="h-11 max-w-44 rounded-md border bg-background px-2 text-sm text-foreground sm:h-8"
              value={userId}
              onChange={(event) => setUserId(event.target.value)}
              data-testid="cal-user-filter"
            >
              <option value="">{t('allUsers')}</option>
              {users.map((user) => (
                <option key={user._id} value={user._id}>
                  {user.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>

      {error ? <ErrorMessage message={error.message} /> : null}
      <div ref={viewRef} className={cn(fitHeight && view === 'agenda' && 'overflow-y-auto')} style={fitHeight && view === 'agenda' ? { maxHeight: fitHeight } : undefined}>
      {isLoading && items.length === 0 ? (
        <div role="status" aria-busy="true" aria-label={t('loading')}>
          <Skeleton className="h-96 w-full rounded-xl" />
        </div>
      ) : view === 'month' ? (
        <MonthView {...common} focusMonth={anchor.slice(0, 7)} onShowDay={(day) => update('day', day)} />
      ) : view === 'agenda' ? (
        <AgendaView {...common} />
      ) : (
        <TimeGridView {...common} />
      )}
      </div>

      {panelOpen && internalPanel ? (
        <InternalEventForm
          key={panelItem?.id ?? `new-internal-${internalDraft?.day}-${internalDraft?.time}`}
          open={panelOpen}
          onOpenChange={(next) => {
            setFormOpen(next);
            if (!next) {
              setInternalDraft(null);
              setDismissedEventId(openEventId);
              if (syncQuery) replaceQueryParam('event', null);
            }
          }}
          item={panelItem}
          draft={formOpen ? internalDraft : null}
          users={users}
          teams={teams}
          customCategories={customCategories}
          canEdit={permissions.canEdit}
          canDelete={permissions.canDelete}
          onSaved={() => mutate()}
        />
      ) : panelOpen ? (
        <AppointmentForm
          key={panelItem?.id ?? `new-${draft?.day}-${draft?.time}`}
          open={panelOpen}
          onOpenChange={(next) => {
            setFormOpen(next);
            if (!next) {
              setDismissedEventId(openEventId);
              if (syncQuery) replaceQueryParam('event', null);
            }
          }}
          item={panelItem}
          draft={formOpen ? draft : null}
          users={users}
          projects={permissions.canViewProjects ? openProjects(projects).map((project) => ({ _id: project._id, number: project.number, name: project.name })) : null}
          canViewClients={permissions.canViewClients}
          canEdit={permissions.canEdit}
          canDelete={permissions.canDelete}
          onSaved={() => mutate()}
        />
      ) : null}
      {subscribeOpen ? <SubscribeDialog open={subscribeOpen} onOpenChange={setSubscribeOpen} /> : null}
    </div>
  );
}
