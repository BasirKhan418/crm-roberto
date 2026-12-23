'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import Link from 'next/link';

import { ChevronLeftIcon, ChevronRightIcon, ExpandIcon, Minimize2Icon, MoveIcon, PencilIcon, PlusIcon, SearchIcon, Settings2Icon, Trash2Icon, XIcon } from 'lucide-react';
import { toast } from 'sonner';

import { absenceText, blockHours, cardTexts, type CardContext } from '@/components/planning/planner/BlockCard';
import { BookingDialog, type BookingDraft, type BookingEdit } from '@/components/planning/planner/BookingDialog';
import { paletteOf } from '@/components/planning/planner/palette';
import { DayTimeline, GanttBoard, ListView, MonthGrid, WeekBoard, type ViewProps } from '@/components/planning/planner/PlannerViews';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Skeleton } from '@/components/ui/skeleton';
import { apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { usePlanningBoard } from '@/hooks/usePlanningBoard';
import { usePlanningSettings } from '@/hooks/usePlanningSettings';
import { useIsMobile } from '@/hooks/use-mobile';
import { useActiveWorkflow } from '@/hooks/useWorkflows';
import { businessToday, dayDate, isDayString } from '@/lib/calendar/view';
import { translate } from '@/lib/i18n/messages';
import { toMinutes, type BoardBlock } from '@/lib/planning/board';
import { formatConflict } from '@/lib/planning/conflict-text';
import type { PlanningConflict } from '@/lib/planning/conflicts';
import {
  blockInRow,
  cardsOf,
  isPlannerPeriod,
  isWorkBlock,
  matchesSearch,
  plannerCountersOfCards,
  plannerRange,
  plannerRows,
  shiftPlannerAnchor,
  simpleStatus,
  visiblePlannerDays,
  type CellCard,
  type PlannerPeriod,
  type PlannerRow,
} from '@/lib/planning/planner-view';
import { timeOf, type PlanningGrouping } from '@/lib/planning/resources';
import { PROJECT_STATUSES } from '@/lib/projects/status';
import { cn } from '@/lib/utils';

const PREFS_KEY = 'crm.planner.prefs.v1';
type Prefs = { grouping?: PlanningGrouping; period?: PlannerPeriod; showWeekend?: boolean; fit?: boolean };

function readPrefs(): Prefs {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(PREFS_KEY) ?? '{}') as Prefs;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export type PlannerPermissions = {
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canConfigure: boolean;
};

/**
 * Universal Planning spec (18 Dec 2026) with the approved compact mockups: one planner for every sector. Period and
 * grouping are chosen separately; the grid fills the screen and scrolls inside (pinned headers), « Fit to screen »
 * sizes the rows to the height, « Focus mode » hides the app frame. Clicking a block opens its details under the grid;
 * blocks move by drag and drop or with « Move » then a click on the target cell (keyboard / touch).
 */
export function Planner({
  locale,
  permissions,
  head,
  initialGrouping = null,
  initialPeriod = null,
  initialDate = null,
  onNewAppointment,
  focus,
  onFocusChange,
}: {
  locale: 'en' | 'fr';
  permissions: PlannerPermissions;
  /** Title and tabs of the Agenda page, shown on the planner's own header row. */
  head: ReactNode;
  initialGrouping?: PlanningGrouping | null;
  initialPeriod?: PlannerPeriod | null;
  initialDate?: string | null;
  /** Workshop: « New appointment » opens the agenda's appointment form (vehicle, repair order…). */
  onNewAppointment?: ((draft: { day: string; time: string; resourceId?: string | null; userId?: string | null }) => void) | null;
  focus: boolean;
  onFocusChange: (focus: boolean) => void;
}) {
  const t = useCallback((key: string, vars?: Record<string, string | number>) => translate(locale, `planner.${key}`, vars), [locale]);
  const today = businessToday();
  const isMobile = useIsMobile();
  const { settings, error: settingsError } = usePlanningSettings();
  const config = settings?.config ?? null;
  const workshop = config?.profile === 'workshop';
  const stored = useMemo(() => (typeof window !== 'undefined' ? readPrefs() : {}), []);
  const [grouping, setGrouping] = useState<PlanningGrouping | null>(initialGrouping ?? stored.grouping ?? null);
  const [period, setPeriod] = useState<PlannerPeriod | null>(initialPeriod ?? (isPlannerPeriod(stored.period) ? stored.period : null));
  const [anchor, setAnchor] = useState<string>(initialDate && /^\d{4}-\d{2}-\d{2}$/.test(initialDate) ? initialDate : today);
  const [showWeekend, setShowWeekend] = useState<boolean | null>(stored.showWeekend ?? null);
  const [fit, setFit] = useState<boolean>(stored.fit ?? true);
  const [filter, setFilter] = useState('');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<CellCard | null>(null);
  // Spec §4: a click on a row label (project, team, person, equipment) lists what it holds in the period.
  const [selectedRowId, setSelectedRowId] = useState<string | null>(null);
  const [moving, setMoving] = useState<BoardBlock | null>(null);
  const [dialog, setDialog] = useState<{ draft: BookingDraft | null; edit: BookingEdit | null } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const draggingRef = useRef<string | null>(null);

  // Defaults of the sector (spec §6) once the configuration is known; a stored grouping the sector lacks falls back.
  const groupings = settings?.groupings ?? [];
  const effectiveGrouping: PlanningGrouping = grouping && groupings.includes(grouping) ? grouping : (config?.defaultGrouping ?? 'person');
  const effectivePeriod: PlannerPeriod = period ?? (workshop ? 'day' : (config?.defaultPeriod as PlannerPeriod | undefined) ?? 'week');
  const weekend = showWeekend ?? settings?.planning.showWeekend ?? false;
  const range = plannerRange(effectivePeriod, anchor);
  const { board, isLoading, error, mutate } = usePlanningBoard(settings ? range : null);

  useEffect(() => {
    try {
      window.localStorage.setItem(PREFS_KEY, JSON.stringify({ grouping: grouping ?? undefined, period: period ?? undefined, showWeekend: showWeekend ?? undefined, fit }));
    } catch {
      // Storage unavailable: the choices still apply for this visit.
    }
  }, [grouping, period, showWeekend, fit]);

  const supervisors = useMemo(() => {
    const ids = new Set((board?.projects ?? []).map((row) => row.supervisorId).filter(Boolean));
    return (board?.people ?? []).filter((row) => ids.has(row.id));
  }, [board]);
  const names = useMemo(() => new Map((board?.people ?? []).map((row) => [row.id, row.name])), [board]);
  const departmentColor = useMemo(() => new Map((settings?.planning.departments ?? []).map((row) => [row.key, row.color])), [settings]);
  const projectColorOf = useMemo(() => new Map((board?.projects ?? []).map((row) => [row.id, row.color])), [board]);
  const colorOf = useCallback(
    (block: BoardBlock) =>
      workshop ? (block.departmentKey ? (departmentColor.get(block.departmentKey) ?? 'slate') : block.projectId ? (projectColorOf.get(block.projectId) ?? 'slate') : 'slate') : block.projectId ? (projectColorOf.get(block.projectId) ?? 'slate') : 'teal',
    [departmentColor, projectColorOf, workshop]
  );
  const dayStart = settings?.planning.dayStart ?? '07:30';
  const dayEnd = settings?.planning.dayEnd ?? '16:00';
  // Equipment / vehicle rows: the operator is the person booked with the machine (same booking, same day).
  const operatorsOf = useCallback(
    (block: BoardBlock) => (block.batchId && board ? [...new Set(board.blocks.filter((row) => row.batchId === block.batchId && row.day === block.day).flatMap((row) => row.userIds))] : []),
    [board]
  );
  const context: CardContext = { locale, grouping: effectiveGrouping, workshop, names, colorOf, dayStart, dayEnd, operatorsOf };

  // One filter (mockups) carrying the former ones: « kind:value » = project, supervisor, status, journey step or
  // department. Absences and internal events stay on the person rows.
  const { workflow: journey } = useActiveWorkflow('project');
  const journeySteps = useMemo(() => [...(journey?.steps ?? [])].sort((a, b) => a.order - b.order), [journey]);
  // Client list 23 Dec 2026 §6: every open project, then the closed ones that still have blocks in the period.
  const filterProjects = useMemo(() => {
    const open = board?.assignableProjects ?? [];
    const known = new Set(open.map((row) => row.id));
    return [...open, ...(board?.projects ?? []).filter((row) => !known.has(row.id))];
  }, [board]);
  const [filterKind, filterValue] = filter ? (filter.split(':') as [string, string]) : ['', ''];
  const blocks = useMemo(() => {
    if (!board) return [];
    const projectById = new Map(board.projects.map((row) => [row.id, row]));
    return board.blocks.filter((block) => {
      const work = isWorkBlock(block);
      if (filterKind && work) {
        const project = block.projectId ? projectById.get(block.projectId) : undefined;
        if (filterKind === 'department' && block.departmentKey !== filterValue) return false;
        if (filterKind === 'project' && block.projectId !== filterValue) return false;
        if (filterKind === 'supervisor' && project?.supervisorId !== filterValue) return false;
        if (filterKind === 'status' && project?.status !== filterValue) return false;
        if (filterKind === 'step' && project?.workflowStep !== filterValue) return false;
      }
      if (search.trim() && work && !matchesSearch(block, search, names, board)) return false;
      return true;
    });
  }, [board, filterKind, filterValue, search, names]);

  const allDays = useMemo(
    () => (board ? visiblePlannerDays(range, { showWeekend: weekend, workingDays: settings?.planning.workingDays ?? [1, 2, 3, 4, 5], blocks }) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- range is derived from period + anchor
    [board, effectivePeriod, anchor, weekend, settings, blocks]
  );
  // Phones: one day of the week at a time, chosen with the day chips (mockups).
  const days = isMobile && effectivePeriod === 'week' ? allDays.filter((day) => day === anchor).concat(allDays.includes(anchor) ? [] : allDays.slice(0, 1)) : allDays;
  const shownBlocks = useMemo(() => blocks.filter((block) => days.includes(block.day)), [blocks, days]);

  const nothingPlannedFor = board && filterKind === 'project' && !shownBlocks.some((block) => isWorkBlock(block)) ? (filterProjects.find((row) => row.id === filterValue) ?? null) : null;

  const rows = useMemo(() => {
    if (!board || !settings) return [];
    const all = plannerRows(effectiveGrouping, { board, departments: settings.planning.departments, labels: { noTeam: '', dates: (start, end) => rowDates(locale, start, end), workload: (minutes) => translate(locale, 'planner.cells.workload', { hours: new Intl.NumberFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { maximumFractionDigits: 1 }).format(minutes / 60) }), members: (count) => translate(locale, count === 1 || (locale === 'fr' && count === 0) ? 'planner.cells.member' : 'planner.cells.members', { count }), resourceStatus: { maintenance: translate(locale, 'fleet.statuses.maintenance'), out_of_service: translate(locale, 'fleet.statuses.out_of_service') } } }, shownBlocks);
    const needle = search.trim().toLowerCase();
    const filtered = all.filter((row) => {
      if (filterKind === 'department' && effectiveGrouping === 'resource') {
        const resource = board.resources.find((item) => item.id === row.id);
        if (resource?.departmentKey && resource.departmentKey !== filterValue) return false;
      }
      if (filterKind === 'department' && effectiveGrouping === 'department') return row.id === filterValue;
      if (filterKind && filterKind !== 'department' && effectiveGrouping === 'project') return shownBlocks.some((block) => isWorkBlock(block) && block.projectId === row.id);
      if (!needle) return true;
      // §7.1: the visible name, the identifier / client under it (reference, plate, client) or what the row holds.
      return [row.name, row.subtitle, row.meta].some((text) => text?.toLowerCase().includes(needle)) || shownBlocks.some((block) => isWorkBlock(block) && blockInRow(block, effectiveGrouping, row.id, board));
    });
    return filtered;
  }, [board, settings, effectiveGrouping, shownBlocks, search, filterKind, filterValue, locale]);

  // P05 (Olavo, 18 Dec): the counters count exactly what the rows show, e.g. a machine reserved with a person is
  // one card in the person view, not two.
  const visibleCards = useMemo(
    () =>
      board
        ? rows.flatMap((row) => days.flatMap((day) => cardsOf(shownBlocks.filter((block) => block.day === day && blockInRow(block, effectiveGrouping, row.id, board)), effectiveGrouping).map((card) => ({ day, card }))))
        : [],
    [board, rows, days, shownBlocks, effectiveGrouping]
  );
  const counters = useMemo(() => plannerCountersOfCards(visibleCards.map((row) => row.card), board?.people.length ?? 0), [visibleCards, board]);
  // Month cells use the same count as the counters (one per person of each displayed card).
  const dayCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const { day, card } of visibleCards) if (isWorkBlock(card.block)) counts.set(day, (counts.get(day) ?? 0) + Math.max(1, card.userIds.length));
    return counts;
  }, [visibleCards]);

  // Fit to screen: rows share the grid's height (55–96 px), « Comfort » keeps 76 px.
  const rootRef = useRef<HTMLDivElement | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const [height, setHeight] = useState<number | null>(null);
  const [gridHeight, setGridHeight] = useState(480);
  useLayoutEffect(() => {
    const update = () => {
      if (!rootRef.current) return;
      // Mockups: the grid scrolls, never the page. The planner takes the window height minus what is above it and
      // what the page puts below it (card and page padding), measured rather than guessed.
      const rect = rootRef.current.getBoundingClientRect();
      const top = focus ? 0 : rect.top + window.scrollY;
      let below = 0;
      if (!focus) {
        for (let element = rootRef.current.parentElement; element && element !== document.body; element = element.parentElement) {
          const style = getComputedStyle(element);
          below += (parseFloat(style.paddingBottom) || 0) + (parseFloat(style.borderBottomWidth) || 0) + (parseFloat(style.marginBottom) || 0);
        }
      }
      // On a phone the toolbar is tall: the grid still keeps at least 360 px under it (the page scrolls to it).
      const toolbar = gridRef.current ? gridRef.current.getBoundingClientRect().top - rect.top : 0;
      setHeight(Math.max(520, window.innerHeight - Math.min(top, 260) - Math.min(below, 96), toolbar + 360));
      if (gridRef.current) setGridHeight(gridRef.current.clientHeight);
    };
    update();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(update) : null;
    if (observer && gridRef.current) observer.observe(gridRef.current);
    window.addEventListener('resize', update);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', update);
    };
  }, [focus, board, effectivePeriod]);
  const rowHeight = fit ? Math.max(55, Math.min(96, Math.floor((gridHeight - 36) / Math.max(1, rows.length)))) : 76;

  function changeAnchor(next: string) {
    setAnchor(next);
    setSelected(null);
  }

  const groupingLabel = (value: PlanningGrouping) => {
    if (value === 'project' && config) return t(`groupings.project_${config.projectVariant}`);
    if (value === 'resource' && config) return t(`groupings.resource_${config.resourceVariant}`);
    if (value === 'department' && config?.departmentVariant) return t(`groupings.department_${config.departmentVariant}`);
    return t(`groupings.${value}`);
  };
  // Until the sector is known (first load, or an error), the generic word: never an empty counter label.
  const projectsWord = (config ? t(`groupings.project_${config.projectVariant}`) : t('groupings.project')).toLowerCase();
  // French uses the singular for 0 and 1 (« 0 conflit », « 1 chantier »), English for 1 only.
  const singular = (count: number) => (locale === 'fr' ? count <= 1 : count === 1);
  const counted = (key: string, count: number, extra: Record<string, string | number> = {}) => t(singular(count) ? `counters.${key}_one` : `counters.${key}`, { count, ...extra });
  const projectsCounted = (count: number) => t('counters.projects', { count, items: singular(count) ? projectsWord.replace(/s$/, '') : projectsWord });

  const periodLabel = (() => {
    const fmt = (options: Intl.DateTimeFormatOptions, day: string) => new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { ...options, timeZone: 'UTC' }).format(dayDate(day));
    if (effectivePeriod === 'day') return fmt({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }, anchor);
    if (effectivePeriod === 'month' || effectivePeriod === 'gantt') return fmt({ month: 'long', year: 'numeric' }, `${anchor.slice(0, 7)}-01`);
    const visible = allDays.length ? allDays : [range.from, range.to];
    const [first, last] = [visible[0], visible[visible.length - 1]];
    // Approved mockup: « 14 déc. – 18 déc. 2026 »; across years « 28 déc. 2026 – 3 janv. 2027 ».
    if (first.slice(0, 4) === last.slice(0, 4)) return `${fmt({ day: 'numeric', month: 'short' }, first)} – ${fmt({ day: 'numeric', month: 'short', year: 'numeric' }, last)}`;
    return `${fmt({ day: 'numeric', month: 'short', year: 'numeric' }, first)} – ${fmt({ day: 'numeric', month: 'short', year: 'numeric' }, last)}`;
  })();

  /** Reference a move / edit / delete applies to. */
  const refOf = (block: BoardBlock, whole = false) =>
    whole && block.batchId ? `batch:${block.batchId}` : block.kind === 'assignment' ? `assignment:${block.recordId}` : `booking:${block.recordId}`;

  async function moveBlock(block: BoardBlock, target: { rowId: string; day: string; minute?: number }) {
    if (block.kind !== 'assignment') return;
    const body: Record<string, unknown> = { startDate: target.day };
    if (block.spanStart && block.spanEnd && block.spanStart !== block.spanEnd) {
      const length = Math.round((dayDate(block.spanEnd).getTime() - dayDate(block.spanStart).getTime()) / 86_400_000);
      // The dragged day lands on the target day: the whole assignment shifts by the same number of days.
      const offset = Math.round((dayDate(target.day).getTime() - dayDate(block.day).getTime()) / 86_400_000);
      const start = new Date(dayDate(block.spanStart).getTime() + offset * 86_400_000).toISOString().slice(0, 10);
      body.startDate = start;
      body.endDate = new Date(dayDate(start).getTime() + length * 86_400_000).toISOString().slice(0, 10);
    }
    if (target.minute !== undefined) {
      const duration = toMinutes(block.end) - toMinutes(block.start);
      const start = Math.max(0, Math.min(1440 - duration, target.minute));
      body.startTime = timeOf(start);
      body.endTime = timeOf(start + duration);
    }
    const person = block.userIds[0];
    if (effectiveGrouping === 'person' && target.rowId !== person) body.reassign = { fromUserId: person, toUserId: target.rowId };
    const result = await sendBusinessRequest(`/api/planning/bookings/${encodeURIComponent(refOf(block))}`, 'PATCH', body);
    setMoving(null);
    if (!result.ok) {
      const conflicts = (result.payload as { conflicts?: PlanningConflict[] } | undefined)?.conflicts ?? [];
      toast.error(apiMessageText(locale, result.message), { description: conflicts.slice(0, 3).map((row) => formatConflict(row, locale)).join('\n') || undefined });
      return;
    }
    toast.success(t('details.moved'));
    setSelected(null);
    await mutate();
  }

  function onDropAt(target: { rowId: string; day: string; minute?: number }) {
    const block = moving ?? (draggingRef.current ? (board?.blocks.find((row) => row.id === draggingRef.current) ?? null) : null);
    draggingRef.current = null;
    if (block) void moveBlock(block, target);
  }

  async function remove(ref: string) {
    const result = await sendBusinessRequest(`/api/planning/bookings/${encodeURIComponent(ref)}`, 'DELETE');
    setConfirmDelete(null);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('details.deleted'));
    setSelected(null);
    await mutate();
  }

  function openNew() {
    const day = anchor < range.from || anchor > range.to ? range.from : anchor;
    if (workshop && onNewAppointment) {
      onNewAppointment({ day, time: dayStart });
      return;
    }
    setDialog({ draft: { day }, edit: null });
  }

  const viewProps: ViewProps | null =
    board && settings
      ? {
          rows,
          days,
          blocks: shownBlocks,
          grouping: effectiveGrouping,
          board,
          context,
          today,
          rowHeight,
          rowLabel: groupingLabel(effectiveGrouping),
          selectedId: selected?.block.id ?? null,
          onOpen: (card) => {
            if (moving) return;
            setSelectedRowId(null);
            setSelected(card);
          },
          selectedRowId,
          onOpenRow: (row) => {
            if (moving) return;
            setSelected(null);
            setSelectedRowId((current) => (current === row.id ? null : row.id));
          },
          canMove: permissions.canEdit,
          moving: Boolean(moving),
          onDropAt,
          onShowDay: (day) => {
            setPeriod('day');
            changeAnchor(day);
          },
          workingDays: settings.planning.workingDays,
        }
      : null;

  const legend = (() => {
    if (!board) return [];
    if (workshop) return (settings?.planning.departments ?? []).map((row) => ({ key: row.key, label: row.label, color: row.color }));
    const used = [...new Set(shownBlocks.map((block) => block.projectId).filter((id): id is string => Boolean(id)))];
    return used.map((id) => board.projects.find((row) => row.id === id)).filter(Boolean).map((row) => ({ key: row!.id, label: row!.name, color: row!.color }));
  })();

  const groupButtons = (
    <div className="flex gap-1 max-sm:-mx-1 max-sm:w-[calc(100%+0.5rem)] max-sm:overflow-x-auto max-sm:px-1 sm:flex-wrap" role="group" aria-label={t('groupingsLabel')} data-testid="planner-groupings">
      {groupings.map((value) => (
        <Button
          key={value}
          type="button"
          size="sm"
          variant={effectiveGrouping === value ? 'default' : 'outline'}
          aria-pressed={effectiveGrouping === value}
          className="h-11 shrink-0 px-2.5 text-xs sm:h-8"
          onClick={() => {
            setGrouping(value);
            setSelected(null);
          }}
          data-testid={`planner-group-${value}`}
        >
          {groupingLabel(value)}
        </Button>
      ))}
    </div>
  );

  const content = (() => {
    if (settingsError || error) return <ErrorMessage message={(settingsError ?? error)!.message} />;
    if (!viewProps || (isLoading && !board)) return <Skeleton className="h-full min-h-80 w-full rounded-lg" />;
    if (effectivePeriod === 'list') return <ListView blocks={shownBlocks} context={context} onOpen={viewProps.onOpen} selectedId={viewProps.selectedId} grouping={effectiveGrouping} />;
    if (effectivePeriod === 'month') return <MonthGrid days={allDays} blocks={shownBlocks} counts={dayCounts} context={context} today={today} onShowDay={viewProps.onShowDay} showWeekend={weekend} />;
    if (rows.length === 0) return <p className="p-6 text-center text-sm text-muted-foreground">{t('cells.noRows')}</p>;
    if (effectivePeriod === 'day') return <DayTimeline {...viewProps} dayStart={dayStart} dayEnd={dayEnd} />;
    if (effectivePeriod === 'gantt') return <GanttBoard {...viewProps} />;
    return <WeekBoard {...viewProps} />;
  })();

  const selectedBlock = selected?.block ?? null;
  const selectedRow: PlannerRow | null = (selectedRowId && rows.find((row) => row.id === selectedRowId)) || null;
  const rowCards =
    selectedRow && board
      ? cardsOf(
          shownBlocks.filter((block) => blockInRow(block, effectiveGrouping, selectedRow.id, board)),
          effectiveGrouping,
        ).sort((a, b) => (a.block.day + a.block.start).localeCompare(b.block.day + b.block.start))
      : [];
  const rowProject = selectedRow && effectiveGrouping === 'project' ? board?.projects.find((row) => row.id === selectedRow.id) : null;
  const detailRows = selectedBlock && board ? detailsOf(selected!, board, context, t) : [];

  return (
    <div
      ref={rootRef}
      className={cn('flex min-h-0 flex-col gap-1.5', focus && 'fixed inset-0 z-50 bg-background p-2')}
      style={focus ? undefined : { height: height ?? undefined }}
      data-testid="planner"
      onDragStart={(event) => {
        draggingRef.current = (event.target as HTMLElement).closest('[data-block-id]')?.getAttribute('data-block-id') ?? null;
      }}
    >
      <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1">
        {head}
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-pressed={fit}
            className={cn('h-11 text-xs max-sm:hidden sm:h-8', fit && 'border-sky-200 bg-sky-100 font-semibold text-sky-900 hover:bg-sky-100/80 dark:border-sky-900 dark:bg-sky-950 dark:text-sky-100')}
            onClick={() => setFit(!fit)}
            data-testid="planner-fit"
          >
            {fit ? t('actions.fit') : t('actions.comfort')}
          </Button>
          <Button type="button" size="sm" variant="outline" aria-pressed={focus} className="h-11 text-xs sm:h-8" onClick={() => onFocusChange(!focus)} data-testid="planner-focus">
            {focus ? <Minimize2Icon className="size-3.5" aria-hidden /> : <ExpandIcon className="size-3.5" aria-hidden />}
            {focus ? t('actions.exitFocus') : t('actions.focus')}
          </Button>
          {permissions.canConfigure ? (
            <Button asChild type="button" size="icon" variant="outline" className="size-11 sm:size-8" aria-label={t('actions.settings')}>
              <Link href="/settings/planning">
                <Settings2Icon className="size-4" aria-hidden />
              </Link>
            </Button>
          ) : null}
          {permissions.canCreate ? (
            <Button type="button" size="sm" className="h-11 text-xs sm:h-8" onClick={openNew} data-testid="planner-new">
              <PlusIcon className="size-4" aria-hidden />
              {workshop && onNewAppointment ? t('actions.newAppointment') : t('actions.newBooking')}
            </Button>
          ) : null}
        </div>
      </div>

      <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border bg-background" aria-label={groupingLabel(effectiveGrouping)}>
        <div className="flex shrink-0 flex-col gap-1.5 border-b px-2.5 py-1.5">
          <div className="flex flex-wrap items-center gap-2">
            {groupButtons}
            <div className="ml-auto flex items-center gap-1.5 max-sm:grid max-sm:w-full max-sm:grid-cols-2 sm:flex-wrap">
              <label className="relative">
                <span className="sr-only">{t('actions.search')}</span>
                <SearchIcon className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
                <input
                  type="search"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder={t('actions.search')}
                  className="h-11 w-full rounded-md border bg-background pr-2 pl-7 text-xs sm:h-8 sm:w-44 lg:w-56"
                  data-testid="planner-search"
                />
              </label>
              <select
                aria-label={t('filters.label')}
                className="h-11 w-full rounded-md border bg-background px-2 text-xs sm:h-8 sm:w-auto sm:max-w-52"
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
                data-testid="planner-filter"
              >
                <option value="">{workshop ? t('filters.allDepartments') : t('filters.allProjects', { items: projectsWord })}</option>
                {(settings?.planning.departments ?? []).length ? (
                  <optgroup label={t('groupings.department')}>
                    {(settings?.planning.departments ?? []).map((row) => (
                      <option key={row.key} value={`department:${row.key}`}>
                        {row.label}
                      </option>
                    ))}
                  </optgroup>
                ) : null}
                {filterProjects.length ? (
                  <optgroup label={config ? t(`groupings.project_${config.projectVariant}`) : t('groupings.project')}>
                    {filterProjects.map((row) => (
                      <option key={row.id} value={`project:${row.id}`}>
                        {row.number} · {row.name}
                      </option>
                    ))}
                  </optgroup>
                ) : null}
                {!workshop && supervisors.length ? (
                  <optgroup label={translate(locale, 'planning.ui.supervisorFilter')}>
                    {supervisors.map((person) => (
                      <option key={person.id} value={`supervisor:${person.id}`}>
                        {person.name}
                      </option>
                    ))}
                  </optgroup>
                ) : null}
                {journeySteps.length ? (
                  <optgroup label={translate(locale, 'construction.charts.step')}>
                    {journeySteps.map((item) => (
                      <option key={item.key} value={`step:${item.key}`}>
                        {item.label[locale] || item.label.fr || item.key}
                      </option>
                    ))}
                  </optgroup>
                ) : (
                  <optgroup label={translate(locale, 'planning.ui.statusFilter')}>
                    {PROJECT_STATUSES.filter((value) => value !== 'cancelled' && value !== 'completed').map((value) => (
                      <option key={value} value={`status:${value}`}>
                        {translate(locale, `projects.statuses.${value}`)}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1">
              <Button type="button" variant="outline" size="icon" className="size-11 sm:size-8" aria-label={t('actions.previous')} onClick={() => changeAnchor(shiftPlannerAnchor(effectivePeriod, anchor, -1))} data-testid="planner-prev">
                <ChevronLeftIcon className="size-4" aria-hidden />
              </Button>
              <Button type="button" variant="outline" size="sm" className="h-11 text-xs sm:h-8" onClick={() => changeAnchor(today)} data-testid="planner-today">
                {t('actions.today')}
              </Button>
              <Button type="button" variant="outline" size="icon" className="size-11 sm:size-8" aria-label={t('actions.next')} onClick={() => changeAnchor(shiftPlannerAnchor(effectivePeriod, anchor, 1))} data-testid="planner-next">
                <ChevronRightIcon className="size-4" aria-hidden />
              </Button>
            </div>
            <h2 className="text-sm font-bold first-letter:uppercase" aria-live="polite" data-testid="planner-period">
              {periodLabel}
            </h2>
            <label className="sr-only" htmlFor="planner-date">
              {t('actions.goToDate')}
            </label>
            <input
              id="planner-date"
              type="date"
              value={anchor}
              onChange={(event) => (isDayString(event.target.value) ? changeAnchor(event.target.value) : undefined)}
              className="h-11 w-36 rounded-md border bg-background px-2 text-xs max-sm:hidden sm:h-8"
              data-testid="planner-date"
            />
            <div className="ml-auto flex flex-wrap items-center gap-1 max-sm:w-full">
              {effectivePeriod !== 'day' ? (
                <label className="mr-1 flex items-center gap-1 text-xs text-muted-foreground">
                  <input type="checkbox" className="size-4" checked={weekend} onChange={(event) => setShowWeekend(event.target.checked)} data-testid="planner-weekend" />
                  {t('actions.weekend')}
                </label>
              ) : null}
              <div className="flex gap-1 max-sm:w-full sm:flex-wrap" role="group" aria-label={t('periodsLabel')}>
                {(['day', 'week', 'month', 'list', 'gantt'] as const).map((value) => (
                  <Button
                    key={value}
                    type="button"
                    size="sm"
                    variant={effectivePeriod === value ? 'default' : 'outline'}
                    aria-pressed={effectivePeriod === value}
                    className="h-11 px-2.5 text-xs max-sm:flex-1 max-sm:px-1 sm:h-8"
                    onClick={() => {
                      setPeriod(value);
                      setSelected(null);
                    }}
                    data-testid={`planner-period-${value}`}
                  >
                    {t(`periods.${value}`)}
                  </Button>
                ))}
              </div>
            </div>
          </div>
          {isMobile && effectivePeriod === 'week' ? (
            <div className="flex flex-wrap gap-1" data-testid="planner-mobile-days">
              {allDays.map((day) => (
                <Button key={day} type="button" size="sm" variant={day === anchor ? 'default' : 'outline'} className="h-11 px-2 text-xs" onClick={() => setAnchor(day)}>
                  {new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { weekday: 'short', day: 'numeric', timeZone: 'UTC' }).format(dayDate(day))}
                </Button>
              ))}
            </div>
          ) : null}
          {nothingPlannedFor ? (
            <p className="rounded-md bg-muted/60 px-3 py-2 text-xs" role="status" data-testid="planner-filter-empty">
              {t('filters.nothingPlanned', { name: `${nothingPlannedFor.number} · ${nothingPlannedFor.name}` })}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
            <p className="flex flex-wrap items-center gap-x-3 gap-y-0.5" data-testid="planner-counters">
              {workshop ? (
                <>
                  <span data-testid="planner-count-work">{counterText(counted('interventions', counters.work))}</span>
                  <span>{counterText(counted('vehicles', counters.vehicles))}</span>
                  <span>{counterText(t('counters.inProgress', { count: counters.inProgress }))}</span>
                </>
              ) : (
                <>
                  <span>{counterText(counted('people', counters.people))}</span>
                  <span>{counterText(projectsCounted(counters.projects))}</span>
                  <span data-testid="planner-count-work">{counterText(counted('assignments', counters.work))}</span>
                </>
              )}
              <span className="inline-flex items-center gap-1" data-testid="planner-count-conflicts">
                <span className={cn('size-2 rounded-full', counters.conflicts ? 'bg-red-500' : 'bg-emerald-500')} aria-hidden />
                {counterText(t(singular(counters.conflicts) ? 'counters.conflict' : 'counters.conflicts', { count: counters.conflicts }))}
              </span>
            </p>
            <ul className="hidden flex-wrap items-center gap-x-3 gap-y-0.5 sm:flex" aria-label="legend" data-testid="planner-legend">
              {legend.slice(0, 8).map((row) => (
                <li key={row.key} className="inline-flex items-center gap-1">
                  <span className={cn('size-2 rounded-full', paletteOf(row.color).dot)} aria-hidden />
                  {row.label}
                </li>
              ))}
              {legend.length > 8 ? <li>{t('legend.more', { count: legend.length - 8 })}</li> : null}
              <li className="inline-flex items-center gap-1">
                <span className="size-2 rounded-full bg-slate-400" aria-hidden />
                {t('legend.unavailable')}
              </li>
            </ul>
          </div>
        </div>

        {/* A focusable region: the keyboard can scroll the grid even on a day with nothing to tab to (WCAG 2.1.1). */}
        <div ref={gridRef} className="min-h-0 flex-1 overflow-auto overscroll-contain [--planner-label-w:9rem] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:[--planner-label-w:13rem]" role="region" aria-label={t('gridLabel')} tabIndex={0} data-testid="planner-grid">
          {content}
        </div>

        {moving ? (
          <div className="flex shrink-0 items-center justify-between gap-2 border-t bg-sky-50 px-3 py-1.5 text-xs text-sky-950 dark:bg-sky-950 dark:text-sky-100" role="status">
            <span>{t('footer.moveMode', { title: moving.title })}</span>
            <Button type="button" size="sm" variant="outline" className="h-8 text-xs" onClick={() => setMoving(null)}>
              {t('footer.cancelMove')}
            </Button>
          </div>
        ) : (
          <p className="shrink-0 border-t px-3 py-1 text-[11px] text-muted-foreground">{effectiveGrouping === 'person' && permissions.canEdit ? t('footer.drag') : t('footer.click')}</p>
        )}

        {selectedRow && board && !selectedBlock ? (
          <div className="max-h-[39vh] shrink-0 overflow-auto border-t bg-muted/40 p-3" data-testid="planner-row-details">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="truncate text-sm font-semibold">{selectedRow.name}</h3>
                {selectedRow.subtitle ? <p className="truncate text-xs text-slate-600 dark:text-slate-300">{selectedRow.subtitle}</p> : null}
              </div>
              <Button type="button" variant="ghost" size="icon" className="size-11 sm:size-8" aria-label={t('details.close')} onClick={() => setSelectedRowId(null)}>
                <XIcon className="size-4" aria-hidden />
              </Button>
            </div>
            {rowProject ? (
              <dl className="mt-2 grid gap-x-4 gap-y-1 text-xs sm:grid-cols-[auto_1fr]">
                <dt className="text-slate-600 dark:text-slate-300">{t('details.supervisor')}</dt>
                <dd>{(rowProject.supervisorId && board.people.find((row) => row.id === rowProject.supervisorId)?.name) || t('details.none')}</dd>
                <dt className="text-slate-600 dark:text-slate-300">{t('details.dates')}</dt>
                <dd>{rowDates(locale, rowProject.startDate, rowProject.endDate) ?? t('details.none')}</dd>
                <dt className="text-slate-600 dark:text-slate-300">{t('details.status')}</dt>
                <dd>{t(`statuses.${simpleStatus(rowProject.status)}`)}</dd>
                {typeof rowProject.progress === 'number' ? (
                  <>
                    <dt className="text-slate-600 dark:text-slate-300">{t('details.progress')}</dt>
                    <dd>{Math.round(rowProject.progress)} %</dd>
                  </>
                ) : null}
              </dl>
            ) : selectedRow.meta ? (
              <p className="mt-2 text-xs">
                <span className="text-slate-600 dark:text-slate-300">{effectiveGrouping === 'resource' ? t('details.operators') : ''}</span>
                {effectiveGrouping === 'resource' ? ' ' : ''}
                {selectedRow.meta}
              </p>
            ) : null}
            <h4 className="mt-3 text-xs font-semibold">{t('details.rowPlanned')}</h4>
            {rowCards.length ? (
              <ul className="mt-1 grid gap-1" data-testid="planner-row-items">
                {rowCards.map((card) => {
                  const text = cardTexts(card, context);
                  return (
                    <li key={card.key}>
                      <button
                        type="button"
                        className="flex w-full min-w-0 items-baseline gap-2 rounded px-1.5 py-1 text-left text-xs hover:bg-background focus-visible:outline-2 focus-visible:outline-ring"
                        onClick={() => {
                          setSelectedRowId(null);
                          setSelected(card);
                        }}
                      >
                        <span className="shrink-0 tabular-nums text-slate-600 dark:text-slate-300">
                          {rowDates(locale, card.block.day, null)}
                          {text.line?.includes(text.hours) ? '' : ` · ${text.hours}`}
                        </span>
                        <span className="min-w-0 truncate font-medium">{text.heading}</span>
                        {text.line ? <span className="min-w-0 truncate text-slate-600 dark:text-slate-300">{text.line}</span> : null}
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">{t('details.rowNothing')}</p>
            )}
            {rowProject ? (
              <Button asChild size="sm" variant="outline" className="mt-2 h-11 text-xs sm:h-8">
                <Link href={`/projects/${rowProject.id}`}>{t('details.openProject')}</Link>
              </Button>
            ) : null}
          </div>
        ) : null}

        {selectedBlock && board ? (
          <div className="max-h-[39vh] shrink-0 overflow-auto border-t bg-muted/40 p-3" data-testid="planner-details">
            <div className="flex items-start justify-between gap-2">
              <h3 className="text-sm font-semibold">{selectedBlock.kind === 'absence' ? absenceText(selectedBlock, locale) : selectedBlock.task || selectedBlock.title || t('details.title')}</h3>
              <Button type="button" variant="ghost" size="icon" className="size-11 sm:size-8" aria-label={t('details.close')} onClick={() => setSelected(null)}>
                <XIcon className="size-4" aria-hidden />
              </Button>
            </div>
            <dl className="mt-2 grid grid-cols-2 gap-2 text-xs sm:grid-cols-3 lg:grid-cols-4">
              {detailRows.map((row) => (
                <div key={row.label} className="rounded-md border bg-background p-2">
                  <dt className="text-[10px] text-muted-foreground">{row.label}</dt>
                  <dd className="mt-0.5 font-medium">{row.value}</dd>
                </div>
              ))}
            </dl>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {(selectedBlock.kind === 'assignment' || (selectedBlock.kind === 'booking' && selectedBlock.batchId)) && permissions.canEdit ? (
                <>
                  <Button type="button" size="sm" variant="outline" className="h-11 text-xs sm:h-8" onClick={() => setDialog({ draft: null, edit: { ref: refOf(selectedBlock), block: selectedBlock } })} data-testid="planner-edit">
                    <PencilIcon className="size-3.5" aria-hidden />
                    {t('details.edit')}
                  </Button>
                  {selectedBlock.batchId && board.blocks.filter((row) => row.batchId === selectedBlock.batchId && row.day === selectedBlock.day).length > 1 ? (
                    <Button type="button" size="sm" variant="outline" className="h-11 text-xs sm:h-8" onClick={() => setDialog({ draft: null, edit: { ref: refOf(selectedBlock, true), block: selectedBlock } })}>
                      <PencilIcon className="size-3.5" aria-hidden />
                      {t('details.wholeBooking', { count: board.blocks.filter((row) => row.batchId === selectedBlock.batchId && row.day === selectedBlock.day).length })}
                    </Button>
                  ) : null}
                  {selectedBlock.kind === 'assignment' ? (
                    <Button type="button" size="sm" variant="outline" className="h-11 text-xs sm:h-8" onClick={() => setMoving(selectedBlock)} data-testid="planner-move">
                      <MoveIcon className="size-3.5" aria-hidden />
                      {t('details.move')}
                    </Button>
                  ) : null}
                </>
              ) : null}
              {(selectedBlock.kind === 'assignment' || (selectedBlock.kind === 'booking' && selectedBlock.batchId)) && permissions.canDelete ? (
                <Button type="button" size="sm" variant="outline" className="h-11 text-xs text-destructive sm:h-8" onClick={() => setConfirmDelete(refOf(selectedBlock))} data-testid="planner-delete">
                  <Trash2Icon className="size-3.5" aria-hidden />
                  {t('details.delete')}
                </Button>
              ) : null}
              {selectedBlock.projectId ? (
                <Button asChild size="sm" variant="outline" className="h-11 text-xs sm:h-8">
                  <Link href={`/projects/${selectedBlock.projectId}`}>{t('details.openProject')}</Link>
                </Button>
              ) : null}
              {selectedBlock.kind === 'booking' && !selectedBlock.batchId ? (
                <Button asChild size="sm" variant="outline" className="h-11 text-xs sm:h-8">
                  <Link href={`/calendar?tab=general&view=day&date=${selectedBlock.day}&event=${selectedBlock.recordId}`}>{t('details.openAgenda')}</Link>
                </Button>
              ) : null}
              {selectedBlock.kind === 'internal' ? (
                <Button asChild size="sm" variant="outline" className="h-11 text-xs sm:h-8">
                  <Link href={`/calendar?tab=internal&view=day&date=${selectedBlock.day}&event=${selectedBlock.recordId}`}>{t('details.openAgenda')}</Link>
                </Button>
              ) : null}
              {selectedBlock.kind === 'absence' ? (
                <Button asChild size="sm" variant="outline" className="h-11 text-xs sm:h-8">
                  <Link href="/team/absences">{t('details.openAbsences')}</Link>
                </Button>
              ) : null}
            </div>
          </div>
        ) : null}
      </section>

      {dialog && board ? (
        <BookingDialog
          key={dialog.edit?.ref ?? `new-${dialog.draft?.day}`}
          open
          onOpenChange={(next) => (!next ? setDialog(null) : undefined)}
          board={board}
          draft={dialog.draft}
          edit={dialog.edit}
          dayStart={dayStart}
          dayEnd={dayEnd}
          locale={locale}
          onSaved={async () => {
            setSelected(null);
            await mutate();
          }}
        />
      ) : null}

      <AlertDialog open={Boolean(confirmDelete)} onOpenChange={(next) => (!next ? setConfirmDelete(null) : undefined)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('details.deleteTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{t('details.deleteDescription')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('dialog.cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={() => confirmDelete && void remove(confirmDelete)} data-testid="planner-delete-confirm">
              {t('details.delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/** « 6 employees » with the number in bold (mockup status line). */
function counterText(text: string): ReactNode {
  const match = /^(\d+)(.*)$/.exec(text);
  if (!match) return text;
  return (
    <>
      <strong className="text-[12px] text-foreground">{match[1]}</strong>
      {match[2]}
    </>
  );
}

function detailsOf(card: CellCard, board: NonNullable<ReturnType<typeof usePlanningBoard>['board']>, context: CardContext, t: (key: string, vars?: Record<string, string | number>) => string) {
  const block = card.block;
  const project = block.projectId ? board.projects.find((row) => row.id === block.projectId) : null;
  const vehicle = block.vehicleId ? board.vehicles.find((row) => row.id === block.vehicleId) : null;
  // Everything saved with this block (same booking, same day): the people and the equipment of the whole booking.
  const together = block.batchId ? board.blocks.filter((row) => row.batchId === block.batchId && row.day === block.day) : card.blocks;
  const resourceIds = [...new Set([...card.blocks, ...together].flatMap((row) => row.resourceIds))];
  const resources = resourceIds.map((id) => board.resources.find((row) => row.id === id)?.name ?? '').filter(Boolean);
  const day = new Intl.DateTimeFormat(context.locale === 'fr' ? 'fr-FR' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(dayDate(block.day));
  const span = block.spanStart && block.spanEnd && block.spanStart !== block.spanEnd ? ` (${block.spanStart} → ${block.spanEnd})` : '';
  const rows: Array<{ label: string; value: string }> = [];
  if (block.kind === 'absence' || block.kind === 'internal') {
    rows.push({ label: t('details.people'), value: card.userIds.map((id) => context.names.get(id) ?? '').filter(Boolean).join(', ') || '—' });
    rows.push({ label: t('details.date'), value: day });
    rows.push({ label: t('details.hours'), value: blockHours(block, context) });
    rows.push({ label: t('details.status'), value: block.kind === 'absence' ? t('details.absence') : t('details.internal') });
    return rows;
  }
  // A workshop booking without a repair order has none to show (its title is the vehicle, listed below).
  if (project || !vehicle) rows.push({ label: t('details.project'), value: project ? `${project.number} · ${project.name}` : block.title || '—' });
  if (block.clientName) rows.push({ label: t('details.client'), value: block.clientName });
  const people = [...new Set([...card.userIds, ...together.flatMap((row) => row.userIds)])];
  rows.push({ label: t('details.people'), value: people.map((id) => context.names.get(id) ?? '').filter(Boolean).join(', ') || '—' });
  rows.push({ label: t('details.hours'), value: blockHours(block, context) });
  rows.push({ label: t('details.date'), value: `${day}${span}` });
  rows.push({ label: t('details.resources'), value: resources.join(', ') || t('details.notReserved') });
  if (vehicle) rows.push({ label: t('details.vehicle'), value: [vehicle.label, vehicle.plate].filter(Boolean).join(' · ') });
  if (block.task) rows.push({ label: t('details.task'), value: block.task });
  rows.push({ label: t('details.status'), value: t(`statuses.${simpleStatus(block.status)}`) + (block.conflict ? ` · ${t('cells.conflict')}` : '') });
  return rows;
}

/** « 14 déc. – 18 déc. 2026 » style dates for a project row; one day when the end is missing. */
function rowDates(locale: 'en' | 'fr', start: string | null, end: string | null): string | null {
  const format = (day: string, year: boolean) =>
    new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}), timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));
  if (start && end) return `${format(start, false)} – ${format(end, true)}`;
  if (start) return format(start, false);
  if (end) return format(end, true);
  return null;
}
