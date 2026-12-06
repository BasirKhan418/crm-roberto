'use client';

/**
 * Free-trial banner of the CRM shell (data-testid trial-banner): days left while the trial runs (dismissible for the
 * day until the last 3 days), or the read-only notice once it ended (not dismissible). "Subscribe" opens
 * Settings → Subscription. The generic licence banner stays silent for trial licences (components/licence-banner.tsx).
 */
import Link from 'next/link';
import { useState } from 'react';
import { LockIcon, SparklesIcon, XIcon } from 'lucide-react';

import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { useAuthMe } from '@/hooks/useAuthMe';
import { translate } from '@/lib/i18n/messages';
import { localDayKey } from '@/lib/licence-banner';
import { SUBSCRIBE_PATH } from '@/lib/trial/http';
import { cn } from '@/lib/utils';

const STORAGE_PREFIX = 'trial-banner-dismissed:';

function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function TrialBanner() {
  const { user } = useAuthMe();
  const { locale } = useLocale();
  const [dismissedDay, setDismissedDay] = useState<string | null>(null);
  const trial = user?.trial;
  if (!trial || (trial.phase !== 'active' && trial.phase !== 'expired')) return null;

  const expired = trial.phase === 'expired';
  const storageKey = `${STORAGE_PREFIX}${user?.companyId ?? 'none'}`;
  const today = localDayKey(new Date());
  const dismissible = !expired && trial.daysLeft > 3;
  const stored = dismissedDay ?? (typeof window === 'undefined' ? null : readStorage(storageKey));
  if (dismissible && stored === today) return null;

  const message = expired
    ? translate(locale, 'trial.banner.expired')
    : trial.daysLeft <= 1
      ? translate(locale, 'trial.banner.activeLastDay')
      : translate(locale, 'trial.banner.active', { days: trial.daysLeft });

  function dismiss() {
    try {
      window.localStorage.setItem(storageKey, today);
    } catch {
      // Storage unavailable: hidden for this page only.
    }
    setDismissedDay(today);
  }

  return (
    <div
      role="status"
      data-testid="trial-banner"
      data-phase={trial.phase}
      className={cn(
        'flex items-start gap-3 rounded-xl border px-3 py-2 text-sm',
        expired
          ? 'border-red-300 bg-red-50 text-red-950 dark:border-red-800 dark:bg-red-950 dark:text-red-50'
          : 'border-sky-200 bg-sky-50 text-sky-950 dark:border-sky-800 dark:bg-sky-950 dark:text-sky-50'
      )}
    >
      {expired ? <LockIcon className="mt-0.5 size-4 shrink-0" aria-hidden /> : <SparklesIcon className="mt-0.5 size-4 shrink-0" aria-hidden />}
      <div className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3">
        <p className="min-w-0 break-words font-medium">{message}</p>
        <p className="hidden min-w-0 text-xs opacity-80 lg:block">{translate(locale, 'trial.banner.testNotice')}</p>
        <Link href={SUBSCRIBE_PATH} data-testid="trial-banner-subscribe" className="inline-flex min-h-11 items-center font-semibold underline underline-offset-4 sm:min-h-0">
          {translate(locale, 'trial.banner.subscribe')}
        </Link>
      </div>
      {dismissible ? (
        <Button type="button" variant="ghost" size="icon" className="size-11 shrink-0 sm:size-8" onClick={dismiss} aria-label="Dismiss">
          <XIcon className="size-4" />
        </Button>
      ) : null}
    </div>
  );
}
