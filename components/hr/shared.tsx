'use client';

import type { ReactNode } from 'react';

import Link from 'next/link';

import { dayDate } from '@/lib/calendar/view';
import type { DueState } from '@/lib/hr/constants';
import { translate } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';

export type Locale = 'en' | 'fr';
export const hrText = (locale: Locale) => (key: string, vars?: Record<string, string | number>) => translate(locale, `hr.${key}`, vars);
export type HrText = ReturnType<typeof hrText>;

/** A counted text in the singular or the plural (keys `<key>.one` and `<key>.other`): « 1 jour ouvré », « 2 jours ouvrés ». */
export const hrCount = (locale: Locale, key: string, count: number) =>
  translate(locale, `hr.${key}.${(locale === 'fr' ? Math.abs(count) < 2 : count === 1) ? 'one' : 'other'}`, { count: formatDays(locale, count) });

export const formatDay = (locale: Locale, day: string, style: 'long' | 'short' | 'dayMonth' = 'short') =>
  new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { day: 'numeric', month: style === 'short' ? 'short' : 'long', ...(style === 'dayMonth' ? {} : { year: 'numeric' }), timeZone: 'UTC' }).format(dayDate(day));

/** « 5 January 2027 » or « 5 January 2027 – 8 January 2027 », written the same way on every line. */
export const formatPeriod = (locale: Locale, from: string, to: string) => {
  const t = hrText(locale);
  return from === to ? t('detail.onDay', { date: formatDay(locale, from) }) : t('detail.fromTo', { from: formatDay(locale, from), to: formatDay(locale, to) });
};

export type Tone = 'neutral' | 'green' | 'amber' | 'red' | 'blue';
const TONES: Record<Tone, string> = {
  neutral: 'border-border bg-muted text-foreground',
  green: 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-100',
  amber: 'border-amber-200 bg-amber-50 text-amber-950 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100',
  red: 'border-red-200 bg-red-50 text-red-900 dark:border-red-900 dark:bg-red-950 dark:text-red-100',
  blue: 'border-sky-200 bg-sky-50 text-sky-900 dark:border-sky-900 dark:bg-sky-950 dark:text-sky-100',
};

/** A state, always as text (never colour alone). */
export function Pill({ tone = 'neutral', children, testId }: { tone?: Tone; children: ReactNode; testId?: string }) {
  return (
    <span className={cn('inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap', TONES[tone])} data-testid={testId}>
      {children}
    </span>
  );
}
export const dueTone = (state: DueState): Tone => (state === 'overdue' ? 'red' : state === 'due' ? 'amber' : 'green');

export function Section({ title, hint, action, children, testId }: { title: string; hint?: string; action?: ReactNode; children: ReactNode; testId?: string }) {
  return (
    <section className="space-y-3 rounded-2xl border bg-background p-4" data-testid={testId}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="font-semibold">{title}</h2>
          {hint ? <p className="max-w-2xl text-xs text-muted-foreground">{hint}</p> : null}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

/** Cards of different heights without empty areas between them: they fill two columns on a computer, one on a phone. */
export const CARD_COLUMNS = 'gap-4 lg:columns-2 [&>*]:mb-4 [&>*]:break-inside-avoid';

export const Empty = ({ children }: { children: ReactNode }) => <p className="text-sm text-muted-foreground">{children}</p>;

/** Label and value pairs; empty values are left out. */
export function Facts({ items, empty }: { items: Array<{ label: string; value: ReactNode }>; empty: string }) {
  const shown = items.filter((item) => item.value !== null && item.value !== undefined && item.value !== '');
  if (shown.length === 0) return <Empty>{empty}</Empty>;
  return (
    <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
      {shown.map((item) => (
        <div key={item.label} className="min-w-0">
          <dt className="text-xs text-muted-foreground">{item.label}</dt>
          <dd className="break-words">{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export const PhoneLink = ({ phone }: { phone: string }) => (
  <a href={`tel:${phone.replace(/[^\d+]/g, '')}`} className="inline-flex min-h-11 items-center underline-offset-2 hover:underline sm:min-h-0">
    {phone}
  </a>
);

export function Initials({ name, className }: { name: string; className?: string }) {
  const letters = name.split(/\s+/).filter(Boolean);
  return (
    <span className={cn('flex shrink-0 items-center justify-center rounded-full bg-primary/10 font-semibold text-primary', className ?? 'size-11 text-sm')} aria-hidden>
      {`${letters[0]?.[0] ?? ''}${letters.length > 1 ? letters[letters.length - 1][0] : ''}`.toUpperCase()}
    </span>
  );
}

type HrPage = 'dashboard' | 'employees' | 'time' | 'payslips';
/** The HR pages this person may open; nothing when there is only one. */
export function HrNav({ current, t, can }: { current: HrPage; t: HrText; can: (moduleKey: 'hr' | 'hrConfidential' | 'hrTime', action: 'view' | 'edit') => boolean }) {
  const pages: Array<[HrPage, string]> = [
    ...(can('hr', 'view') ? ([['dashboard', '/hr'], ['employees', '/hr/employees']] as Array<[HrPage, string]>) : []),
    ...(can('hrTime', 'view') ? ([['time', '/hr/time']] as Array<[HrPage, string]>) : []),
    ...(can('hr', 'edit') && can('hrConfidential', 'edit') ? ([['payslips', '/hr/payslips']] as Array<[HrPage, string]>) : []),
  ];
  if (pages.length < 2) return null;
  return (
    <nav className="flex flex-wrap gap-1.5" aria-label={t('title')}>
      {pages.map(([key, href]) => (
        <Link
          key={key}
          href={href}
          aria-current={current === key ? 'page' : undefined}
          className={cn('inline-flex min-h-11 items-center rounded-full border px-4 text-sm sm:min-h-9', current === key ? 'border-primary bg-primary text-primary-foreground' : 'bg-background text-muted-foreground hover:bg-muted')}
          data-testid={`hr-nav-${key}`}
        >
          {t(`nav.${key}`)}
        </Link>
      ))}
    </nav>
  );
}

export const formatEuros = (locale: Locale, cents: number) => new Intl.NumberFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { style: 'currency', currency: 'EUR' }).format(cents / 100);
/** « 2026-12 » → « December 2026 ». */
export const formatMonth = (locale: Locale, month: string) => new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`));
export const formatDays = (locale: Locale, days: number) => new Intl.NumberFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { maximumFractionDigits: 1 }).format(days);

/** A figure with its label (hours, days of leave). */
export function Figure({ label, value, tone, testId }: { label: string; value: string; tone?: 'amber' | 'red'; testId?: string }) {
  return (
    <div className="min-w-0 rounded-xl border bg-background px-3 py-2" data-testid={testId}>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={cn('text-lg font-semibold tabular-nums', tone === 'amber' && 'text-amber-700 dark:text-amber-400', tone === 'red' && 'text-red-700 dark:text-red-400')}>{value}</p>
    </div>
  );
}
