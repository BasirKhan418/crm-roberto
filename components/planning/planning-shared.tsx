'use client';

import { BriefcaseMedicalIcon, CircleHelpIcon, GraduationCapIcon, HourglassIcon, PalmtreeIcon, UserRoundIcon, WalletIcon } from 'lucide-react';

import { initials } from '@/components/business/UserAvatarStack';
import { dayDate } from '@/lib/calendar/view';
import { translate, type TranslationLocale } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';

/** M05/F1: small pieces shared by the planning grids and the mobile agenda. */

const ABSENCE_TYPES = new Set(['holiday', 'sickness', 'training', 'unpaid', 'other', 'recovery', 'personal']);

/** Icon of an absence type (static switch: the react-hooks lint forbids components picked during render). */
export function AbsenceIcon({ type, className }: { type: string | null | undefined; className?: string }) {
  switch (type) {
    case 'holiday':
      return <PalmtreeIcon className={className} aria-hidden />;
    case 'sickness':
      return <BriefcaseMedicalIcon className={className} aria-hidden />;
    case 'training':
      return <GraduationCapIcon className={className} aria-hidden />;
    case 'unpaid':
      return <WalletIcon className={className} aria-hidden />;
    case 'recovery':
      return <HourglassIcon className={className} aria-hidden />;
    case 'personal':
      return <UserRoundIcon className={className} aria-hidden />;
    default:
      return <CircleHelpIcon className={className} aria-hidden />;
  }
}

export function absenceTypeLabel(locale: TranslationLocale, type: string | null | undefined): string {
  if (type === 'unavailable') return translate(locale, 'agenda.items.unavailable');
  return translate(locale, `absences.types.${type && ABSENCE_TYPES.has(type) ? type : 'other'}`);
}

const intl = (locale: TranslationLocale) => (locale === 'fr' ? 'fr-FR' : 'en-GB');

/** Day label in UTC (days are calendar days, never shifted by the browser zone). */
export function formatPlanningDay(locale: TranslationLocale, day: string, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat(intl(locale), { ...options, timeZone: 'UTC' }).format(dayDate(day));
}

/**
 * A week as « 14 – 20 déc. 2026 » (test report v3): the month is written once when both days share it, and the
 * dash keeps a space on each side in every language.
 */
export function formatPlanningRange(locale: TranslationLocale, from: string, to: string): string {
  const format = new Intl.DateTimeFormat(intl(locale), { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  return format.formatRange(dayDate(from), dayDate(to)).replace(/\s*[–-]\s*/u, ' – ');
}

/** Progress bar with its percentage as text (never colour alone). */
export function ProgressBar({ value, label, className }: { value: number; label: string; className?: string }) {
  const clamped = Math.max(0, Math.min(100, value));
  return (
    <div className={cn('flex items-center gap-2', className)}>
      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={clamped} aria-label={label}>
        <div className="h-full rounded-full bg-emerald-600" style={{ width: `${clamped}%` }} />
      </div>
      <span className="w-11 shrink-0 text-right text-xs font-medium tabular-nums">{`${Math.round(clamped)} %`}</span>
    </div>
  );
}

export function PersonInitials({ name, className }: { name: string; className?: string }) {
  return (
    <span
      className={cn('inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-sky-100 text-[10px] font-semibold text-sky-900 dark:bg-sky-900 dark:text-sky-100', className)}
      aria-hidden
    >
      {initials(name)}
    </span>
  );
}

export function LateBadge({ label }: { label: string }) {
  return <span className="inline-flex items-center rounded-full border border-red-700 px-1.5 py-0.5 text-[10px] font-semibold text-red-700 dark:border-red-300 dark:text-red-300">{label}</span>;
}
