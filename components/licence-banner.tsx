'use client';

/**
 * M09/F1: licence banner in the CRM shell (data-testid licence-banner). Trial ending (≤ 7 days), payment overdue /
 * grace, cancelled in grace (lib/licence-banner.ts). Dismissible for the day (localStorage, try/catch: private mode
 * and blocked storage simply keep the banner). Administrators see "Contact us" → /settings/modules (licence details
 * and module requests; M11 turns it into "Manage billing").
 */
import Link from 'next/link';
import { useState } from 'react';
import { AlertTriangleIcon, XIcon } from 'lucide-react';

import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { useAuthMe } from '@/hooks/useAuthMe';
import { translate } from '@/lib/i18n/messages';
import { canManageLicence, isDismissedToday, licenceBannerMessage, licenceBannerState, licenceBannerStorageKey, localDayKey } from '@/lib/licence-banner';

function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Storage unavailable (private mode, quota): the dismissal lasts for this page only.
  }
}

export function LicenceBanner() {
  const { user } = useAuthMe();
  const { locale } = useLocale();
  // Day the user dismissed the banner, per company key ("" = not dismissed in this session).
  const [dismissedDays, setDismissedDays] = useState<Record<string, string>>({});

  if (!user) return null;
  // The free trial has its own banner (components/trial/trial-banner.tsx).
  if (user.trial && (user.trial.phase === 'active' || user.trial.phase === 'expired')) return null;
  const now = new Date();
  const state = licenceBannerState(user.licence, now);
  if (!state) return null;

  const storageKey = licenceBannerStorageKey(user.companyId);
  const stored = dismissedDays[storageKey] ?? (typeof window === 'undefined' ? null : readStorage(storageKey));
  if (isDismissedToday(stored, now)) return null;

  function dismiss() {
    const today = localDayKey(new Date());
    writeStorage(storageKey, today);
    setDismissedDays((current) => ({ ...current, [storageKey]: today }));
  }

  return (
    <div
      role="status"
      data-testid="licence-banner"
      data-kind={state.kind}
      className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-50"
    >
      <AlertTriangleIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3">
        <p className="min-w-0 break-words font-medium">{licenceBannerMessage(state, locale)}</p>
        {canManageLicence(user.role) ? (
          <Link
            href="/settings/modules"
            data-testid="licence-banner-contact"
            className="inline-flex min-h-11 items-center font-semibold underline underline-offset-4 sm:min-h-0"
          >
            {translate(locale, 'licence.banner.contactUs')}
          </Link>
        ) : null}
      </div>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-11 shrink-0 text-amber-950 hover:bg-amber-100 sm:size-8 dark:text-amber-50 dark:hover:bg-amber-900"
        aria-label={translate(locale, 'licence.banner.dismiss')}
        data-testid="licence-banner-dismiss"
        onClick={dismiss}
      >
        <XIcon className="size-4" aria-hidden />
      </Button>
    </div>
  );
}
