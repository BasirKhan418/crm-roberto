import { translate } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';

const STYLES: Record<string, string> = {
  available: 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-100',
  in_use: 'border-sky-200 bg-sky-50 text-sky-900 dark:border-sky-900 dark:bg-sky-950 dark:text-sky-100',
  maintenance: 'border-amber-200 bg-amber-50 text-amber-950 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100',
  out_of_service: 'border-red-200 bg-red-50 text-red-900 dark:border-red-900 dark:bg-red-950 dark:text-red-100',
};

/** Fleet & equipment status, always as text (never colour alone). */
export function FleetStatusBadge({ status, locale }: { status: string; locale: 'en' | 'fr' }) {
  return (
    <span className={cn('inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap', STYLES[status] ?? STYLES.available)} data-testid="fleet-status-badge">
      {translate(locale, `fleet.statuses.${status}`)}
    </span>
  );
}
