'use client';

import { Suspense, useEffect, useMemo, useState } from 'react';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import useSWR from 'swr';

import { AlertTriangleIcon, ForkliftIcon, MapPinIcon, PlusIcon, SearchIcon, UsersIcon } from 'lucide-react';

import CrmShell from '@/components/crm-shell';
import { FleetForm } from '@/components/fleet/FleetForm';
import { FleetStatusBadge } from '@/components/fleet/FleetStatusBadge';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuthMe } from '@/hooks/useAuthMe';
import { useCompanyFleet, type FleetItem } from '@/hooks/useCompanyFleet';
import { fetchJson } from '@/hooks/useCustomFields';
import { usePlanningSettings } from '@/hooks/usePlanningSettings';
import { businessToday, dayDate } from '@/lib/calendar/view';
import { deadlineState, FLEET_CATEGORIES, FLEET_STATUSES, fleetCategoryOf, type FleetCategory } from '@/lib/fleet/constants';
import { translate } from '@/lib/i18n/messages';
import { canAccessCrmPath, getDefaultCrmLandingPath, hasModuleActionAccess } from '@/lib/route-access';
import { cn } from '@/lib/utils';

const formatDay = (locale: 'en' | 'fr', day: string) => new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(dayDate(day));

/**
 * Fleet & equipment (client request 18 Dec 2026), under Internal management for every sector: the company's own
 * vehicles, machinery, equipment and tools with their status (manual, or « in use » from the planning), location,
 * assigned employees and next deadline. Records are the planner resources, so they are booked in the Planning.
 */
function FleetPageContent() {
  const router = useRouter();
  const { locale } = useLocale();
  const { user, loading } = useAuthMe();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `fleet.${key}`, vars);
  const allowed = canAccessCrmPath('/fleet', user?.role, user?.modulePermissions, user?.featureFlags);
  const canManage =
    hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey: 'planning', action: 'manage' }) ||
    hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey: 'settings', action: 'manage' });
  const [archived, setArchived] = useState(false);
  const [category, setCategory] = useState<FleetCategory | 'all'>('all');
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState(false);
  const { items, error, mutate } = useCompanyFleet(archived, allowed);
  const { settings } = usePlanningSettings(allowed);
  const { data: peopleData } = useSWR<{ items: Array<{ _id: string; name: string }> }>(canManage && allowed ? '/api/settings/planning/people' : null, fetchJson, { revalidateOnFocus: false });
  const people = (peopleData?.items ?? []).map((row) => ({ id: row._id, name: row.name }));
  const today = businessToday();

  useEffect(() => {
    if (!loading && !allowed) router.replace(getDefaultCrmLandingPath(user?.role, user?.modulePermissions, user?.featureFlags, user?.hiddenModules));
  }, [allowed, loading, router, user?.featureFlags, user?.hiddenModules, user?.modulePermissions, user?.role]);

  const statusOf = (item: FleetItem) => (item.status === 'available' && item.inUse ? 'in_use' : item.status);
  const counts = useMemo(() => {
    const out: Record<string, number> = { all: items?.length ?? 0 };
    for (const item of items ?? []) out[fleetCategoryOf(item.kind)] = (out[fleetCategoryOf(item.kind)] ?? 0) + 1;
    return out;
  }, [items]);
  const visible = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return (items ?? []).filter((item) => {
      if (category !== 'all' && fleetCategoryOf(item.kind) !== category) return false;
      if (status && (item.status === 'available' && item.inUse ? 'in_use' : item.status) !== status) return false;
      if (!needle) return true;
      return [item.name, item.reference, item.brand, item.model, item.location].some((value) => value?.toLowerCase().includes(needle));
    });
  }, [items, category, status, search]);
  const dueCount = (items ?? []).filter((item) => !item.archivedAt && item.deadlines.some((row) => deadlineState(row, today) !== 'ok')).length;

  const title = t('title');
  if (loading) {
    return (
      <CrmShell title={title}>
        <Skeleton className="h-96 w-full rounded-2xl" />
      </CrmShell>
    );
  }
  if (!allowed) return null;

  return (
    <CrmShell title={title}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-0.5">
            <h1 className="font-heading text-2xl font-bold tracking-tight">{title}</h1>
            <p className="max-w-3xl text-sm text-muted-foreground">{t('subtitle')}</p>
          </div>
          {canManage ? (
            <Button className="min-h-11 sm:min-h-9" onClick={() => setCreating(true)} data-testid="fleet-add">
              <PlusIcon className="size-4" aria-hidden />
              {t('list.add')}
            </Button>
          ) : null}
        </div>

        <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('list.kind')} data-testid="fleet-categories">
          {(['all', ...FLEET_CATEGORIES] as const).map((value) => (
            <Button
              key={value}
              type="button"
              size="sm"
              variant={category === value ? 'default' : 'outline'}
              aria-pressed={category === value}
              className="min-h-11 sm:min-h-8"
              onClick={() => setCategory(value)}
              data-testid={`fleet-category-${value}`}
            >
              {t(`categories.${value}`)}
              <span className="ml-1 text-xs opacity-70">{counts[value] ?? 0}</span>
            </Button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="relative min-w-60 flex-1">
            <span className="sr-only">{t('list.search')}</span>
            <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={t('list.search')}
              className="h-11 w-full rounded-md border bg-background pr-3 pl-9 text-sm sm:h-9"
              data-testid="fleet-search"
            />
          </label>
          <select aria-label={t('list.statusFilter')} className="h-11 rounded-md border bg-background px-2 text-sm sm:h-9" value={status} onChange={(event) => setStatus(event.target.value)} data-testid="fleet-status-filter">
            <option value="">{t('list.allStatuses')}</option>
            {['available', 'in_use', ...FLEET_STATUSES.filter((value) => value !== 'available')].map((value) => (
              <option key={value} value={value}>
                {t(`statuses.${value}`)}
              </option>
            ))}
          </select>
          <label className="flex min-h-11 items-center gap-2 text-sm sm:min-h-9">
            <Checkbox checked={archived} onCheckedChange={(next) => setArchived(next === true)} data-testid="fleet-show-archived" />
            {t('list.showArchived')}
          </label>
        </div>

        {dueCount ? (
          <p className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100" role="status" data-testid="fleet-due">
            <AlertTriangleIcon className="size-4 shrink-0" aria-hidden />
            {t('list.dueCount', { count: dueCount })}
          </p>
        ) : null}

        {error ? (
          <ErrorMessage message={error.message} />
        ) : !items ? (
          <Skeleton className="h-64 w-full rounded-2xl" />
        ) : visible.length === 0 ? (
          <p className="rounded-2xl border border-dashed p-8 text-center text-sm text-muted-foreground">{items.length ? t('list.emptyFiltered') : t('list.empty')}</p>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" data-testid="fleet-list">
            {visible.map((item) => {
              const next = item.deadlines[0];
              const state = next ? deadlineState(next, today) : 'ok';
              const assigned = item.assignedUserIds.map((id) => item.assignedNames[id]).filter(Boolean);
              return (
                <li key={item._id}>
                  <Link
                    href={`/fleet/${item._id}`}
                    className={cn('flex h-full gap-3 rounded-xl border bg-background p-3 transition-colors hover:border-primary/40 hover:bg-muted/30', item.archivedAt && 'opacity-60')}
                    data-testid={`fleet-item-${item._id}`}
                  >
                    <div className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted">
                      {item.photoUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element -- short-lived signed URL behind the API
                        <img src={item.photoUrl} alt="" className="size-full object-cover" loading="lazy" />
                      ) : (
                        <ForkliftIcon className="size-6 text-muted-foreground" aria-hidden />
                      )}
                    </div>
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-start justify-between gap-2">
                        <p className="truncate font-semibold">{item.name}</p>
                        <FleetStatusBadge status={statusOf(item)} locale={locale} />
                      </div>
                      <p className="truncate text-xs text-muted-foreground">
                        {[translate(locale, `garage.resources.kinds.${item.kind}`), item.reference, [item.brand, item.model].filter(Boolean).join(' ')].filter(Boolean).join(' · ')}
                      </p>
                      {item.inUse ? <p className="truncate text-xs">{t('list.usedBy', { label: item.inUse.label })}</p> : null}
                      {/* Client spec 21 Dec 2026 §3.6: current assignment (employee + phone, or site). No link inside the card link. */}
                      {item.assignment ? (
                        <p className="truncate text-xs" data-testid={`fleet-item-assignment-${item._id}`}>
                          {item.assignment.target === 'project'
                            ? translate(locale, 'fleetAssignment.toProject', { project: item.assignment.project?.label ?? '—' })
                            : [item.assignment.user?.name, item.assignment.user?.phone].filter(Boolean).join(' · ')}
                        </p>
                      ) : null}
                      <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                        {item.location ? (
                          <span className="inline-flex items-center gap-1">
                            <MapPinIcon className="size-3" aria-hidden />
                            {item.location}
                          </span>
                        ) : null}
                        {assigned.length ? (
                          <span className="inline-flex items-center gap-1">
                            <UsersIcon className="size-3" aria-hidden />
                            {assigned.slice(0, 2).join(', ')}
                            {assigned.length > 2 ? ` +${assigned.length - 2}` : ''}
                          </span>
                        ) : null}
                      </div>
                      <p className={cn('text-xs', state === 'overdue' ? 'font-semibold text-red-700 dark:text-red-400' : state === 'due' ? 'font-semibold text-amber-700 dark:text-amber-400' : 'text-muted-foreground')}>
                        {next ? t('list.nextDeadline', { kind: t(`deadlineKinds.${next.kind}`), date: formatDay(locale, next.dueDate) }) : t('list.noDeadline')}
                        {next && state !== 'ok' ? ` · ${t(`deadlineStates.${state}`)}` : ''}
                      </p>
                      {item.archivedAt ? <p className="text-xs text-muted-foreground">{t('list.archived')}</p> : null}
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {creating ? (
        <FleetForm
          open
          onOpenChange={setCreating}
          item={null}
          people={people}
          departments={settings?.planning.departments ?? []}
          locale={locale}
          defaultKind={category === 'all' ? 'company_vehicle' : FLEET_CATEGORY_DEFAULT[category]}
          onSaved={async (created) => {
            await mutate();
            router.push(`/fleet/${created._id}`);
          }}
        />
      ) : null}
    </CrmShell>
  );
}

const FLEET_CATEGORY_DEFAULT: Record<FleetCategory, string> = { vehicles: 'company_vehicle', machinery: 'machine', equipment: 'equipment', tools: 'tool', spaces: 'room' };

export default function FleetPage() {
  return (
    <Suspense fallback={null}>
      <FleetPageContent />
    </Suspense>
  );
}
