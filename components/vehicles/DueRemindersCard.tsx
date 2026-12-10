'use client';

import Link from 'next/link';

import { WrenchIcon } from 'lucide-react';

import { useLocale } from '@/components/providers/locale-provider';
import { Skeleton } from '@/components/ui/skeleton';
import { ReminderDueBadge } from '@/components/vehicles/ReminderDueBadge';
import { useDueVehicleReminders } from '@/hooks/useVehicles';
import { translate } from '@/lib/i18n/messages';
import { formatMileage } from '@/lib/vehicles/format';

/** Garage sector: open maintenance reminders due within 30 days (overdue first), each opening its vehicle. */
export function DueRemindersCard() {
  const { locale } = useLocale();
  const t = (key: string) => translate(locale, `vehicles.reminders.${key}`);
  const { reminders, isLoading } = useDueVehicleReminders(30);

  return (
    <section className="rounded-2xl border bg-card p-4" aria-labelledby="due-reminders-title" data-testid="due-reminders">
      <h2 id="due-reminders-title" className="mb-3 inline-flex items-center gap-2 text-base font-semibold">
        <WrenchIcon className="size-4 text-muted-foreground" aria-hidden />
        {t('dueSoonTitle')}
      </h2>
      {isLoading && !reminders ? (
        <Skeleton className="h-16 w-full" />
      ) : !reminders || reminders.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('dueSoonEmpty')}</p>
      ) : (
        <ul className="divide-y">
          {reminders.map((reminder) => (
            <li key={reminder._id}>
              <Link href={`/vehicles/${reminder.vehicleId}?tab=reminders`} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm hover:bg-secondary/40">
                <span className="font-mono font-semibold">{reminder.plate ?? '—'}</span>
                <span>
                  {t(`kinds.${reminder.kind}`)}
                  {reminder.label ? ` · ${reminder.label}` : ''}
                </span>
                {reminder.dueMileageKm ? <span className="text-xs text-muted-foreground">{formatMileage(reminder.dueMileageKm, locale)}</span> : null}
                <span className="ml-auto">
                  <ReminderDueBadge dueDate={reminder.dueDate} />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
