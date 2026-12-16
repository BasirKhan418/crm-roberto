'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import useSWR from 'swr';

import { AlertTriangleIcon, SearchIcon } from 'lucide-react';

import CrmShell from '@/components/crm-shell';
import { ProjectStatusBadge } from '@/components/projects/ProjectStatusBadge';
import { useLocale } from '@/components/providers/locale-provider';
import EmptyState from '@/components/ui/EmptyState';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useAuthMe } from '@/hooks/useAuthMe';
import { fetchJson } from '@/hooks/useCustomFields';
import { useProjectPath } from '@/hooks/useProjectPath';
import type { ProjectStatus } from '@/hooks/useProjects';
import { formatDateTime, formatDay } from '@/lib/business-center/format';
import { translate } from '@/lib/i18n/messages';
import { showsConstruction, usesVehicles } from '@/lib/industry/modules';
import { canAccessCrmPath, getDefaultCrmLandingPath } from '@/lib/route-access';
import { cn } from '@/lib/utils';

export type WorkshopOrderView = 'reception' | 'tracking' | 'quality';

/** Client shape of GET /api/workshop/orders (db/repository/workshop.ts WorkshopOrderRow). */
export type WorkshopOrderItem = {
  _id: string;
  number: string;
  name: string;
  status: ProjectStatus;
  step: string | null;
  priority: 'low' | 'normal' | 'high' | 'urgent';
  plate: string | null;
  vehicle: string | null;
  clientName: string | null;
  arrivalAt: string | null;
  expectedCompletionAt: string | null;
  pickupAt: string | null;
  late: boolean;
  reception: { status: string; signedAt: string | null } | null;
  completion: { status: string; version: number; signedAt: string | null } | null;
};

const TAB_OF: Record<WorkshopOrderView, string | null> = { reception: 'reception', tracking: null, quality: 'completion' };

const STATE_STYLES = {
  todo: 'bg-amber-100 text-amber-900 dark:bg-amber-900/60 dark:text-amber-100',
  draft: 'bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-100',
  sent: 'bg-sky-100 text-sky-900 dark:bg-sky-900/60 dark:text-sky-100',
  done: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-900/60 dark:text-emerald-100',
  refused: 'bg-rose-100 text-rose-900 dark:bg-rose-900/60 dark:text-rose-100',
} as const;

function StateBadge({ tone, children }: { tone: keyof typeof STATE_STYLES; children: React.ReactNode }) {
  return <span className={cn('inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold', STATE_STYLES[tone])}>{children}</span>;
}

/**
 * Garages, menu §1: « Réception des véhicules » (expected or received vehicles and their reception report, §6),
 * « Suivi des réparations » (every open repair order by step, §7) and « Contrôle et restitution » (orders in quality
 * control, ready or delivered and their restitution report, §14). Rows open the repair order on the matching tab.
 */
export function WorkshopOrdersPage({ view }: { view: WorkshopOrderView }) {
  const router = useRouter();
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `garage.workshopOrders.${key}`, vars);
  const { user, loading } = useAuthMe();
  const allowed = canAccessCrmPath('/projects', user?.role, user?.modulePermissions, user?.featureFlags) && showsConstruction(user) && usesVehicles(user);

  useEffect(() => {
    if (!loading && user && !allowed) router.replace(getDefaultCrmLandingPath(user.role, user.modulePermissions, user.featureFlags, user.hiddenModules));
  }, [allowed, loading, router, user]);

  const title = t(`${view}.title`);
  if (loading || !user) {
    return (
      <CrmShell title={title}>
        <Skeleton className="h-96 w-full rounded-2xl" />
      </CrmShell>
    );
  }
  if (!allowed) return null;
  return (
    <CrmShell title={title}>
      <div className="space-y-4" data-testid={`workshop-orders-${view}`}>
        <div>
          <h1 className="font-heading text-2xl font-bold tracking-tight">{title}</h1>
          <p className="mt-0.5 text-sm text-muted-foreground">{t(`${view}.description`)}</p>
        </div>
        <WorkshopOrders view={view} />
      </div>
    </CrmShell>
  );
}

function WorkshopOrders({ view }: { view: WorkshopOrderView }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `garage.workshopOrders.${key}`, vars);
  const path = useProjectPath();
  const [search, setSearch] = useState('');
  const query = useSWR<{ success: boolean; items: WorkshopOrderItem[] }>(`/api/workshop/orders?view=${view}`, fetchJson, { revalidateOnFocus: true });
  const items = query.data?.items ?? null;

  const filtered = useMemo(() => {
    if (!items) return null;
    const needle = search.trim().toLowerCase();
    if (!needle) return items;
    const plateNeedle = needle.replace(/[^a-z0-9]/g, '');
    return items.filter(
      (item) =>
        item.number.toLowerCase().includes(needle) ||
        item.name.toLowerCase().includes(needle) ||
        (item.clientName ?? '').toLowerCase().includes(needle) ||
        (item.vehicle ?? '').toLowerCase().includes(needle) ||
        (plateNeedle.length > 0 && (item.plate ?? '').toLowerCase().replace(/[^a-z0-9]/g, '').includes(plateNeedle))
    );
  }, [items, search]);

  const href = (item: WorkshopOrderItem) => (TAB_OF[view] ? `/projects/${item._id}?tab=${TAB_OF[view]}` : `/projects/${item._id}`);

  const receptionState = (item: WorkshopOrderItem) =>
    !item.reception ? (
      <StateBadge tone="todo">{t('reception.todo')}</StateBadge>
    ) : item.reception.status === 'signed' ? (
      <StateBadge tone="done">{item.reception.signedAt ? t('reception.signedOn', { date: formatDay(locale, item.reception.signedAt) }) : t('reception.signed')}</StateBadge>
    ) : (
      <StateBadge tone="draft">{t('reception.draft')}</StateBadge>
    );

  const completionState = (item: WorkshopOrderItem) => {
    const report = item.completion;
    if (!report) return <StateBadge tone="todo">{t('quality.todo')}</StateBadge>;
    if (report.status === 'signed') return <StateBadge tone="done">{report.signedAt ? t('quality.signedOn', { date: formatDay(locale, report.signedAt) }) : t('quality.signed')}</StateBadge>;
    if (report.status === 'sent') return <StateBadge tone="sent">{t('quality.sent')}</StateBadge>;
    if (report.status === 'refused') return <StateBadge tone="refused">{t('quality.refused')}</StateBadge>;
    return <StateBadge tone="draft">{t('quality.draft')}</StateBadge>;
  };

  const vehicleCell = (item: WorkshopOrderItem) => (
    <span>
      <span className="font-mono font-semibold">{item.plate ?? '—'}</span>
      {item.vehicle ? <span className="ml-2 text-muted-foreground">{item.vehicle}</span> : null}
    </span>
  );

  const priority = (item: WorkshopOrderItem) =>
    item.priority === 'high' || item.priority === 'urgent' ? (
      <StateBadge tone={item.priority === 'urgent' ? 'refused' : 'todo'}>{translate(locale, `garage.repairOrder.priorities.${item.priority}`)}</StateBadge>
    ) : null;

  const late = (item: WorkshopOrderItem) =>
    item.late ? (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-rose-700 dark:text-rose-300">
        <AlertTriangleIcon className="size-3.5" aria-hidden />
        {t('late')}
      </span>
    ) : null;

  const body = () => {
    if (query.error) return <ErrorMessage message={(query.error as Error).message} />;
    if (!filtered) return <Skeleton className="h-64 w-full rounded-2xl" />;
    if (filtered.length === 0) return <EmptyState message={t(search ? 'noMatch' : `${view}.empty`)} />;

    if (view === 'tracking') {
      // One column per step of the repair-order path, in order; orders without a known step go first.
      const steps = (path?.steps ?? []).filter((step) => step.key !== 'delivered' && step.key !== 'closed');
      const known = new Set(steps.map((step) => step.key));
      // The step of an order without a stored one is derived from its status, as on its badge.
      const stepOf = (item: WorkshopOrderItem) => (path ? path.stepOf({ _id: item._id, status: item.status, workflowStep: item.step }) : item.step);
      const columns: Array<{ key: string; label: string; orders: WorkshopOrderItem[] }> = [];
      const unknown = filtered.filter((item) => {
        const step = stepOf(item);
        return !step || !known.has(step);
      });
      if (unknown.length > 0) columns.push({ key: '_none', label: t('tracking.noStep'), orders: unknown });
      for (const step of steps) {
        columns.push({ key: step.key, label: path?.label(locale, step.key) ?? step.key, orders: filtered.filter((item) => stepOf(item) === step.key) });
      }
      return (
        <div className="-mx-1 overflow-x-auto pb-2">
          <div className="flex min-w-max gap-3 px-1">
            {columns.map((column) => (
              <section key={column.key} className="w-64 shrink-0 rounded-2xl border bg-muted/30 p-2" aria-label={column.label} data-testid={`tracking-column-${column.key}`}>
                <h2 className="flex items-center justify-between px-1 pb-2 text-sm font-semibold">
                  <span>{column.label}</span>
                  <span className="rounded-full bg-background px-2 text-xs tabular-nums text-muted-foreground">{column.orders.length}</span>
                </h2>
                <ul className="space-y-2">
                  {column.orders.map((item) => (
                    <li key={item._id}>
                      <Link href={href(item)} className="block space-y-1 rounded-xl border bg-card p-2.5 text-sm hover:bg-secondary/40">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-xs font-semibold">{item.plate ?? '—'}</span>
                          {priority(item)}
                        </div>
                        <p className="truncate font-medium">{item.number} · {item.name}</p>
                        <p className="truncate text-xs text-muted-foreground">{[item.clientName, item.vehicle].filter(Boolean).join(' · ') || '—'}</p>
                        {item.expectedCompletionAt ? <p className="text-xs text-muted-foreground">{t('expected', { date: formatDay(locale, item.expectedCompletionAt) })}</p> : null}
                        {late(item)}
                      </Link>
                    </li>
                  ))}
                  {column.orders.length === 0 ? <li className="px-1 py-3 text-center text-xs text-muted-foreground">—</li> : null}
                </ul>
              </section>
            ))}
          </div>
        </div>
      );
    }

    return (
      <div className="overflow-x-auto rounded-2xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('columns.order')}</TableHead>
              <TableHead>{t('columns.vehicle')}</TableHead>
              <TableHead>{t('columns.customer')}</TableHead>
              <TableHead>{t('columns.step')}</TableHead>
              <TableHead>{view === 'reception' ? t('columns.arrival') : t('columns.pickup')}</TableHead>
              <TableHead>{view === 'reception' ? t('columns.receptionReport') : t('columns.restitutionReport')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filtered.map((item) => (
              <TableRow key={item._id} className="relative hover:bg-secondary/40">
                <TableCell>
                  <Link href={href(item)} className="font-medium after:absolute after:inset-0">
                    {item.number}
                  </Link>
                  <span className="block max-w-56 truncate text-xs text-muted-foreground">{item.name}</span>
                </TableCell>
                <TableCell>{vehicleCell(item)}</TableCell>
                <TableCell>{item.clientName ?? '—'}</TableCell>
                <TableCell>
                  <span className="inline-flex flex-col items-start gap-1">
                    <ProjectStatusBadge status={item.status} step={item.step} />
                    {priority(item)}
                  </span>
                </TableCell>
                <TableCell className="text-sm">
                  {view === 'reception'
                    ? item.arrivalAt
                      ? formatDateTime(locale, item.arrivalAt)
                      : '—'
                    : item.pickupAt
                      ? formatDateTime(locale, item.pickupAt)
                      : item.expectedCompletionAt
                        ? t('expected', { date: formatDay(locale, item.expectedCompletionAt) })
                        : '—'}
                  {late(item)}
                </TableCell>
                <TableCell>{view === 'reception' ? receptionState(item) : completionState(item)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    );
  };

  return (
    <div className="space-y-3">
      <div className="relative sm:w-80">
        <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input className="h-10 pl-9" value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t('search')} aria-label={t('search')} data-testid="workshop-orders-search" />
      </div>
      {body()}
    </div>
  );
}
