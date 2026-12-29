'use client';

import { Suspense, useMemo, useState } from 'react';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';

import { PlusIcon, SearchIcon } from 'lucide-react';

import CrmShell from '@/components/crm-shell';
import { EmployeeForm } from '@/components/hr/EmployeeForm';
import { dueTone, formatDay, HrNav, hrText, Initials, Pill } from '@/components/hr/shared';
import { useHrAccess } from '@/components/hr/useHrAccess';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Skeleton } from '@/components/ui/skeleton';
import { apiMessageText } from '@/hooks/business-query';
import { useEmployees, useHrMembers } from '@/hooks/useHr';
import { usePlanningSettings } from '@/hooks/usePlanningSettings';
import { businessToday } from '@/lib/calendar/view';
import { cn } from '@/lib/utils';

const SHOW = ['away', 'due', 'overdue'] as const;
const plain = (value: string) => value.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** The employee files: search, department, and the lists opened from the dashboard cards (?show=away|due|overdue). */
function EmployeesContent() {
  const router = useRouter();
  const params = useSearchParams();
  const { locale } = useLocale();
  const t = hrText(locale);
  const today = businessToday();
  const { loading, allowed, can } = useHrAccess('/hr');
  const enabled = allowed && !loading;
  const [left, setLeft] = useState(false);
  const [search, setSearch] = useState('');
  const [department, setDepartment] = useState('');
  const [show, setShow] = useState<(typeof SHOW)[number] | null>(() => SHOW.find((value) => value === params.get('show')) ?? null);
  const [creating, setCreating] = useState(false);
  const { employees, error, mutate } = useEmployees(left, enabled);
  const { settings } = usePlanningSettings(enabled);
  const { members } = useHrMembers(enabled && can('hr', 'edit') && creating);
  const departments = settings?.planning.departments ?? [];
  const visible = useMemo(() => {
    const words = plain(search).split(/\s+/).filter(Boolean);
    return (employees ?? []).filter((row) => {
      if (department && row.departmentKey !== department) return false;
      if (show === 'away' ? !row.onLeave : show ? row.credentials !== show : false) return false;
      const haystack = plain([row.name, row.employeeNumber, row.jobTitle, row.phone, row.email].filter(Boolean).join(' '));
      return words.every((word) => haystack.includes(word));
    });
  }, [employees, search, department, show]);
  if (!loading && !allowed) return null;
  const title = t('nav.employees');

  return (
    <CrmShell title={title}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h1 className="font-heading text-2xl font-bold tracking-tight">{title}</h1>
          <div className="flex flex-wrap items-center gap-2">
            <HrNav current="employees" t={t} can={can} />
            {can('hr', 'create') ? (
              <Button className="min-h-11 sm:min-h-9" onClick={() => setCreating(true)} data-testid="hr-employee-add">
                <PlusIcon className="size-4" aria-hidden />
                {t('list.add')}
              </Button>
            ) : null}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative min-w-60 flex-1">
            <span className="sr-only">{t('list.search')}</span>
            <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t('list.search')} className="h-11 w-full rounded-md border bg-background pr-3 pl-9 text-sm sm:h-9" data-testid="hr-search" />
          </label>
          {departments.length ? (
            <select aria-label={t('list.department')} className="h-11 rounded-md border bg-background px-2 text-sm sm:h-9" value={department} onChange={(event) => setDepartment(event.target.value)}>
              <option value="">{t('list.allDepartments')}</option>
              {departments.map((row) => (
                <option key={row.key} value={row.key}>
                  {row.label}
                </option>
              ))}
            </select>
          ) : null}
          <label className="flex min-h-11 items-center gap-2 text-sm sm:min-h-9">
            <Checkbox checked={left} onCheckedChange={(next) => setLeft(next === true)} data-testid="hr-show-left" />
            {t('list.showLeft')}
          </label>
        </div>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('dashboard.todo')}>
          {SHOW.map((value) => (
            <Button key={value} type="button" size="sm" variant={show === value ? 'default' : 'outline'} aria-pressed={show === value} className="min-h-11 sm:min-h-8" onClick={() => setShow(show === value ? null : value)}>
              {value === 'away' ? t('list.away') : t(`dueStates.${value}`)}
            </Button>
          ))}
        </div>
        {error ? (
          <ErrorMessage message={apiMessageText(locale, error.message)} />
        ) : !employees ? (
          <Skeleton className="h-64 w-full rounded-2xl" />
        ) : visible.length === 0 ? (
          <p className="rounded-2xl border border-dashed p-8 text-center text-sm text-muted-foreground">{employees.length ? t('list.emptyFiltered') : t('list.empty')}</p>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" data-testid="hr-employee-list">
            {visible.map((row) => (
              <li key={row._id}>
                <Link href={`/hr/employees/${row._id}`} className={cn('flex h-full gap-3 rounded-xl border bg-background p-3 transition-colors hover:border-primary/40 hover:bg-muted/30', row.leftAt && row.leftAt < today && 'opacity-60')} data-testid={`hr-employee-${row._id}`}>
                  <Initials name={row.name} />
                  <span className="min-w-0 flex-1 space-y-1">
                    <span className="block truncate font-semibold">{row.name}</span>
                    <span className="block truncate text-xs text-muted-foreground">{[row.employeeNumber, row.jobTitle, departments.find((item) => item.key === row.departmentKey)?.label].filter(Boolean).join(' · ')}</span>
                    {row.phone ? <span className="block text-xs">{row.phone}</span> : null}
                    <span className="flex flex-wrap gap-1.5 empty:hidden">
                      {row.leftAt ? <Pill>{t(row.leftAt < today ? 'list.left' : 'list.leaving', { date: formatDay(locale, row.leftAt) })}</Pill> : null}
                      {row.onLeave ? <Pill tone="blue">{t('list.away')}</Pill> : null}
                      {row.credentials !== 'ok' ? <Pill tone={dueTone(row.credentials)}>{t(`dueStates.${row.credentials}`)}</Pill> : null}
                      {row.hasAccount ? null : <Pill>{t('list.noAccount')}</Pill>}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
      {creating ? (
        <EmployeeForm
          open
          onOpenChange={setCreating}
          employee={null}
          members={members}
          managers={(employees ?? []).filter((row) => !row.leftAt || row.leftAt >= today)}
          departments={departments}
          confidential={can('hrConfidential', 'edit')}
          locale={locale}
          onSaved={async (id) => {
            await mutate();
            router.push(`/hr/employees/${id}`);
          }}
        />
      ) : null}
    </CrmShell>
  );
}

export default function EmployeesPage() {
  return (
    <Suspense fallback={null}>
      <EmployeesContent />
    </Suspense>
  );
}
