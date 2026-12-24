'use client';

/**
 * M08/F2: filters of the construction dashboard. Desktop (≥ md): one bar (period, status multi-select, supervisor,
 * client, debounced search, reset) + quick toggles. Mobile (< md): a horizontally scrollable chip row (quick toggles +
 * active filters, every chip ≥ 44 px) and a "Filters" chip opening a bottom sheet (vaul drawer through
 * ResponsivePanel, focus returns to the chip) with the same controls and an "Apply" button.
 * Every change goes through `onChange(updater)`: the page applies it to the CURRENT URL filters (no stale closures).
 */
import { useEffect, useId, useRef, useState } from 'react';
import useSWR from 'swr';
import { ChevronDownIcon, RotateCcwIcon, SearchIcon, SlidersHorizontalIcon, XIcon } from 'lucide-react';

import { ResponsivePanel } from '@/components/business/ResponsivePanel';
import { FinancialPeriodSelector } from '@/components/dashboard/financial-period-selector';
import { projectStatusLabel } from '@/components/projects/ProjectStatusBadge';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useCompanyUsers, type CompanyUserOption } from '@/hooks/useCompanyUsers';
import { fetchJson } from '@/hooks/useCustomFields';
import { useIsMobile } from '@/hooks/use-mobile';
import {
  applyQuickToggle,
  countActiveFilters,
  formatPeriodLabel,
  isDefaultStatuses,
  isQuickToggleOn,
  resetFilters,
  withFilters,
  type DashboardPageFilters,
  type QuickToggle,
} from '@/lib/construction/dashboard-query';
import { ALL_DASHBOARD_STATUSES, DASHBOARD_STATUSES, DEFAULT_DASHBOARD_STATUSES, type DashboardStatus } from '@/lib/construction/dashboard-types';
import type { FinancialPeriodSelection } from '@/lib/financial-periods';
import { translate } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';

type Translate = (key: string, vars?: Record<string, string | number>) => string;
type Updater = (current: DashboardPageFilters) => DashboardPageFilters;
type ClientOptionLite = { _id: string; fullName: string };

export type DashboardFiltersProps = {
  filters: DashboardPageFilters;
  /** The period the selector shows (URL, else the API echo, else this month). */
  period: FinancialPeriodSelection;
  onChange: (update: Updater) => void;
  canViewUsers: boolean;
  canViewClients: boolean;
};

const QUICK: QuickToggle[] = ['active', 'upcoming', 'delayed'];
const QUICK_LABEL: Record<QuickToggle, string> = { active: 'filters.quickActive', upcoming: 'filters.quickUpcoming', delayed: 'filters.quickDelayed' };
const SEARCH_DEBOUNCE_MS = 300;
const selectClass = 'h-10 w-full rounded-md border border-input bg-background px-2 text-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none';

function useClientOptions(enabled: boolean): ClientOptionLite[] | null {
  const { data, error } = useSWR<{ success: boolean; data?: ClientOptionLite[] }>(enabled ? '/api/clients?page=1&limit=100&sortBy=fullName&sortOrder=asc' : null, fetchJson, {
    revalidateOnFocus: false,
    shouldRetryOnError: false,
  });
  if (!enabled || error || !data?.data) return null;
  return data.data.map((client) => ({ _id: String(client._id), fullName: client.fullName }));
}

function statusSummary(statuses: DashboardStatus[], locale: 'en' | 'fr', t: Translate): string {
  if (isDefaultStatuses(statuses)) return t('filters.statusDefault');
  if (statuses.length === ALL_DASHBOARD_STATUSES.length && ALL_DASHBOARD_STATUSES.every((status) => statuses.includes(status))) return t('filters.statusAll');
  if (statuses.length <= 2) return statuses.map((status) => projectStatusLabel(locale, status)).join(', ');
  return t('filters.statusCount', { count: statuses.length });
}

function toggleStatus(statuses: DashboardStatus[], status: DashboardStatus): DashboardStatus[] {
  const next = statuses.includes(status) ? statuses.filter((value) => value !== status) : [...statuses, status];
  return next.length === 0 ? [...DEFAULT_DASHBOARD_STATUSES] : next;
}

/**
 * Search box: local text, committed 300 ms after the last keystroke. When the URL search is cleared elsewhere (reset,
 * empty-state button) the box empties too (state adjusted during render, React's "prop changed" pattern).
 */
function SearchBox({ id, value, onCommit, t }: { id: string; value: string; onCommit: (value: string | null) => void; t: Translate }) {
  const [text, setText] = useState(value);
  const [previous, setPrevious] = useState(value);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  if (value !== previous) {
    setPrevious(value);
    if (value === '') setText('');
  }
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    []
  );
  return (
    <div className="space-y-1">
      <Label htmlFor={id} className="text-xs">{t('filters.search')}</Label>
      <div className="relative">
        <SearchIcon className="pointer-events-none absolute top-3 left-2.5 size-4 text-muted-foreground" aria-hidden />
        <Input
          id={id}
          type="search"
          className="h-10 pl-8"
          placeholder={t('filters.searchPlaceholder')}
          maxLength={100}
          value={text}
          data-testid="cd-filter-search"
          onChange={(event) => {
            const value = event.target.value;
            setText(value);
            if (timer.current) clearTimeout(timer.current);
            timer.current = setTimeout(() => onCommit(value.trim() || null), SEARCH_DEBOUNCE_MS);
          }}
        />
      </div>
    </div>
  );
}

function SupervisorSelect({ id, value, users, onChange, t }: { id: string; value: string | null; users: CompanyUserOption[]; onChange: (value: string | null) => void; t: Translate }) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id} className="text-xs">{t('filters.supervisor')}</Label>
      <select id={id} className={selectClass} value={value ?? ''} onChange={(event) => onChange(event.target.value || null)} data-testid="cd-filter-supervisor">
        <option value="">{t('filters.anySupervisor')}</option>
        {value && !users.some((user) => user._id === value) ? <option value={value}>{t('filters.selectedSupervisor')}</option> : null}
        {users.map((user) => (
          <option key={user._id} value={user._id}>
            {user.name}
          </option>
        ))}
      </select>
    </div>
  );
}

function ClientSelect({ id, value, clients, onChange, t }: { id: string; value: string | null; clients: ClientOptionLite[]; onChange: (value: string | null) => void; t: Translate }) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id} className="text-xs">{t('filters.client')}</Label>
      <select id={id} className={selectClass} value={value ?? ''} onChange={(event) => onChange(event.target.value || null)} data-testid="cd-filter-client">
        <option value="">{t('filters.anyClient')}</option>
        {value && !clients.some((client) => client._id === value) ? <option value={value}>{t('filters.selectedClient')}</option> : null}
        {clients.map((client) => (
          <option key={client._id} value={client._id}>
            {client.fullName}
          </option>
        ))}
      </select>
    </div>
  );
}

function QuickToggles({ filters, onToggle, t, large }: { filters: DashboardPageFilters; onToggle: (toggle: QuickToggle) => void; t: Translate; large?: boolean }) {
  return (
    <>
      {QUICK.map((toggle) => {
        const on = isQuickToggleOn(filters, toggle);
        return (
          <button
            key={toggle}
            type="button"
            aria-pressed={on}
            data-testid={`cd-filter-quick-${toggle}`}
            onClick={() => onToggle(toggle)}
            className={cn(
              'inline-flex shrink-0 snap-start items-center rounded-full border px-4 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
              large ? 'min-h-11' : 'min-h-9',
              on ? 'border-primary bg-primary text-primary-foreground' : 'bg-background text-foreground hover:bg-muted'
            )}
          >
            {t(QUICK_LABEL[toggle])}
          </button>
        );
      })}
    </>
  );
}

function StatusPills({ value, onChange, locale, t }: { value: DashboardStatus[]; onChange: (next: DashboardStatus[]) => void; locale: 'en' | 'fr'; t: Translate }) {
  return (
    <fieldset>
      <legend className="mb-1.5 text-xs font-medium">{t('filters.status')}</legend>
      <div className="flex flex-wrap gap-2">
        {DASHBOARD_STATUSES.map((status) => {
          const on = value.includes(status);
          return (
            <button
              key={status}
              type="button"
              aria-pressed={on}
              data-testid={`cd-filter-status-${status}`}
              onClick={() => onChange(toggleStatus(value, status))}
              className={cn(
                'min-h-11 rounded-full border px-4 text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                on ? 'border-primary bg-primary text-primary-foreground' : 'bg-background text-foreground'
              )}
            >
              {projectStatusLabel(locale, status)}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

function DesktopBar({ filters, period, onChange, users, clients, t, locale }: Omit<DashboardFiltersProps, 'canViewUsers' | 'canViewClients'> & { users: CompanyUserOption[] | null; clients: ClientOptionLite[] | null; t: Translate; locale: 'en' | 'fr' }) {
  const baseId = useId();
  const statusId = `${baseId}-status`;
  return (
    <div className="space-y-3 rounded-xl border bg-card/60 p-3 sm:p-4" data-testid="cd-filters">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-[2_1_22rem]" data-testid="cd-filter-period">
          <FinancialPeriodSelector value={period} onChange={(next) => onChange((current) => withFilters(current, { period: next }))} />
        </div>
        <div className="flex-[1_1_11rem] space-y-1">
          <Label htmlFor={statusId} className="text-xs">{t('filters.status')}</Label>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button id={statusId} type="button" variant="outline" className="h-10 w-full justify-between font-normal" data-testid="cd-filter-status">
                <span className="truncate">{statusSummary(filters.status, locale, t)}</span>
                <ChevronDownIcon className="size-4 opacity-60" aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="min-w-56">
              {DASHBOARD_STATUSES.map((status) => (
                <DropdownMenuCheckboxItem
                  key={status}
                  checked={filters.status.includes(status)}
                  data-testid={`cd-filter-status-${status}`}
                  className="min-h-9"
                  onSelect={(event) => event.preventDefault()}
                  onCheckedChange={() => onChange((current) => withFilters(current, { status: toggleStatus(current.status, status) }))}
                >
                  {projectStatusLabel(locale, status)}
                </DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        {users ? (
          <div className="flex-[1_1_11rem]">
            <SupervisorSelect id={`${baseId}-supervisor`} value={filters.supervisorId} users={users} t={t} onChange={(value) => onChange((current) => withFilters(current, { supervisorId: value }))} />
          </div>
        ) : null}
        {clients ? (
          <div className="flex-[1_1_11rem]">
            <ClientSelect id={`${baseId}-client`} value={filters.clientId} clients={clients} t={t} onChange={(value) => onChange((current) => withFilters(current, { clientId: value }))} />
          </div>
        ) : null}
        <div className="flex-[1_1_14rem]">
          <SearchBox id={`${baseId}-search`} value={filters.search ?? ''} t={t} onCommit={(value) => onChange((current) => withFilters(current, { search: value }))} />
        </div>
        <Button
          type="button"
          variant="ghost"
          className="h-10"
          data-testid="cd-filter-reset"
          disabled={countActiveFilters(filters) === 0}
          onClick={() => onChange(resetFilters)}
        >
          <RotateCcwIcon className="size-4" aria-hidden />
          {t('filters.reset')}
        </Button>
      </div>
      <div role="group" aria-label={t('filters.quickLabel')} className="flex flex-wrap gap-2">
        <QuickToggles filters={filters} t={t} onToggle={(toggle) => onChange((current) => applyQuickToggle(current, toggle))} />
      </div>
    </div>
  );
}

type Chip = { key: string; label: string; remove: Updater };

function MobileFilters({ filters, period, onChange, users, clients, t, locale }: Omit<DashboardFiltersProps, 'canViewUsers' | 'canViewClients'> & { users: CompanyUserOption[] | null; clients: ClientOptionLite[] | null; t: Translate; locale: 'en' | 'fr' }) {
  const baseId = useId();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<DashboardPageFilters>(filters);
  const [draftPeriod, setDraftPeriod] = useState<FinancialPeriodSelection>(period);
  const count = countActiveFilters(filters);

  const chips: Chip[] = [];
  if (filters.period) chips.push({ key: 'period', label: t('filters.periodChip', { label: formatPeriodLabel(locale, filters.period) }), remove: (current) => withFilters(current, { period: null }) });
  if (!isDefaultStatuses(filters.status)) chips.push({ key: 'status', label: `${t('filters.status')}: ${statusSummary(filters.status, locale, t)}`, remove: (current) => withFilters(current, { status: [...DEFAULT_DASHBOARD_STATUSES] }) });
  if (filters.supervisorId) {
    const name = users?.find((user) => user._id === filters.supervisorId)?.name ?? t('filters.selectedSupervisor');
    chips.push({ key: 'supervisor', label: `${t('filters.supervisor')}: ${name}`, remove: (current) => withFilters(current, { supervisorId: null }) });
  }
  if (filters.clientId) {
    const name = clients?.find((client) => client._id === filters.clientId)?.fullName ?? t('filters.selectedClient');
    chips.push({ key: 'client', label: `${t('filters.client')}: ${name}`, remove: (current) => withFilters(current, { clientId: null }) });
  }
  if (filters.search) chips.push({ key: 'search', label: t('filters.searchChip', { text: filters.search }), remove: (current) => withFilters(current, { search: null }) });

  function openSheet() {
    setDraft(filters);
    setDraftPeriod(period);
    setOpen(true);
  }

  return (
    <div data-testid="cd-filters" className="min-w-0">
      <div
        role="group"
        aria-label={t('filters.chipsLabel')}
        className="flex snap-x snap-mandatory gap-2 overflow-x-auto pb-1 [scrollbar-width:none]"
        data-testid="cd-filter-chips"
      >
        <button
          type="button"
          onClick={openSheet}
          data-testid="cd-filter-open"
          className="inline-flex min-h-11 shrink-0 snap-start items-center gap-1.5 rounded-full border bg-background px-4 text-sm font-semibold focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <SlidersHorizontalIcon className="size-4" aria-hidden />
          {count > 0 ? t('filters.openWithCount', { count }) : t('filters.open')}
        </button>
        <QuickToggles large filters={filters} t={t} onToggle={(toggle) => onChange((current) => applyQuickToggle(current, toggle))} />
        {chips.map((chip) => (
          <button
            key={chip.key}
            type="button"
            data-testid={`cd-filter-chip-${chip.key}`}
            aria-label={t('filters.removeFilter', { label: chip.label })}
            onClick={() => onChange(chip.remove)}
            className="inline-flex min-h-11 max-w-64 shrink-0 snap-start items-center gap-1.5 rounded-full border border-primary/40 bg-primary/10 px-4 text-sm font-medium text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <span className="truncate">{chip.label}</span>
            <XIcon className="size-4 shrink-0" aria-hidden />
          </button>
        ))}
      </div>

      <ResponsivePanel open={open} onOpenChange={setOpen} title={t('filters.title')} testId="cd-filter-sheet" guard={false}>
        <div className="space-y-4 pt-1">
          <div data-testid="cd-filter-period">
            <FinancialPeriodSelector
              value={draftPeriod}
              onChange={(next) => {
                setDraftPeriod(next);
                setDraft((current) => ({ ...current, period: next }));
              }}
            />
          </div>
          <StatusPills value={draft.status} locale={locale} t={t} onChange={(status) => setDraft((current) => ({ ...current, status }))} />
          {users ? <SupervisorSelect id={`${baseId}-supervisor`} value={draft.supervisorId} users={users} t={t} onChange={(value) => setDraft((current) => ({ ...current, supervisorId: value }))} /> : null}
          {clients ? <ClientSelect id={`${baseId}-client`} value={draft.clientId} clients={clients} t={t} onChange={(value) => setDraft((current) => ({ ...current, clientId: value }))} /> : null}
          <div className="space-y-1">
            <Label htmlFor={`${baseId}-search`} className="text-xs">{t('filters.search')}</Label>
            <Input
              id={`${baseId}-search`}
              type="search"
              className="h-11"
              maxLength={100}
              placeholder={t('filters.searchPlaceholder')}
              value={draft.search ?? ''}
              data-testid="cd-filter-search"
              onChange={(event) => {
                const value = event.target.value;
                setDraft((current) => ({ ...current, search: value }));
              }}
            />
          </div>
          <div className="flex gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              className="h-11 flex-1"
              data-testid="cd-filter-reset"
              onClick={() => {
                onChange(resetFilters);
                setOpen(false);
              }}
            >
              {t('filters.reset')}
            </Button>
            <Button
              type="button"
              className="h-11 flex-1"
              data-testid="cd-filter-apply"
              onClick={() => {
                const next = draft;
                onChange((current) =>
                  withFilters(current, {
                    period: next.period,
                    status: next.status,
                    supervisorId: next.supervisorId,
                    clientId: next.clientId,
                    search: next.search?.trim().slice(0, 100) || null,
                  })
                );
                setOpen(false);
              }}
            >
              {t('filters.apply')}
            </Button>
          </div>
        </div>
      </ResponsivePanel>
    </div>
  );
}

export default function DashboardFilters({ filters, period, onChange, canViewUsers, canViewClients }: DashboardFiltersProps) {
  const { locale } = useLocale();
  const isMobile = useIsMobile();
  const t: Translate = (key, vars) => translate(locale, `construction.${key}`, vars);
  const { users } = useCompanyUsers(canViewUsers);
  const clients = useClientOptions(canViewClients);
  const shared = { filters, period, onChange, users, clients, t, locale };
  return isMobile ? <MobileFilters {...shared} /> : <DesktopBar {...shared} />;
}
