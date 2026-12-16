'use client';

import { useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { PriceDisplay } from '@/components/ui/PriceDisplay';
import { useAuthMe } from '@/hooks/useAuthMe';
import type { AmendmentStatus } from '@/lib/construction/constants';
import { amendmentText } from '@/lib/garage/additional-work';
import { translate, type TranslationLocale } from '@/lib/i18n/messages';
import { usesVehicles } from '@/lib/industry/modules';
import { cn } from '@/lib/utils';

/**
 * M07/F1–F2: small shared pieces of the Progress / Amendments screens.
 *  - CentsOrHidden: an integer-cents amount ONLY when the API sent it (money keys are absent without
 *    projectFinancials:view → nothing is rendered, never "€0.00"). The UI formats; it never computes.
 *  - AmendmentStatusBadge: text + colour (colour is never the only signal).
 *  - formatDateTime / formatDay: Luxembourg time in the user's locale.
 */
/**
 * The `amendments.ui.*` texts of the CRM screens; garages read « Travaux supplémentaires » / "Additional work"
 * (garage.amendmentWording.ui.*, automotive requirements §8) where they have their own wording.
 */
export function useAmendmentUiText(locale: TranslationLocale) {
  const { user } = useAuthMe();
  const garage = usesVehicles(user);
  return (key: string, vars?: Record<string, string | number>) => amendmentText(locale, `amendments.ui.${key}`, garage, vars);
}

export function CentsOrHidden({ cents, locale, className }: { cents: number | null | undefined; locale: TranslationLocale; className?: string }) {
  if (cents === undefined || cents === null || !Number.isFinite(cents)) return null;
  return <PriceDisplay cents={cents} locale={locale === 'fr' ? 'fr-FR' : 'en-GB'} className={cn('tabular-nums', className)} />;
}

/** "−1 234,00 €": PriceDisplay formats the absolute value, so negative amounts get an explicit minus sign. */
export function SignedCents({ cents, locale, className }: { cents: number | null | undefined; locale: TranslationLocale; className?: string }) {
  if (cents === undefined || cents === null || !Number.isFinite(cents)) return null;
  return (
    <span className={cn('tabular-nums', className)}>
      {cents < 0 ? '−' : ''}
      <PriceDisplay cents={Math.abs(cents)} locale={locale === 'fr' ? 'fr-FR' : 'en-GB'} />
    </span>
  );
}

const STATUS_CLASS: Record<AmendmentStatus, string> = {
  reported: 'border-amber-300 bg-amber-50 text-amber-900',
  draft: 'border-slate-300 bg-slate-50 text-slate-800',
  sent: 'border-sky-300 bg-sky-50 text-sky-900',
  accepted: 'border-emerald-300 bg-emerald-50 text-emerald-900',
  refused: 'border-red-300 bg-red-50 text-red-900',
  cancelled: 'border-slate-300 bg-white text-slate-700',
  expired: 'border-orange-300 bg-orange-50 text-orange-900',
};

export function AmendmentStatusBadge({ status, locale, testId }: { status: AmendmentStatus; locale: TranslationLocale; testId?: string }) {
  return (
    <Badge variant="outline" className={cn('h-6', STATUS_CLASS[status])} data-status={status} data-testid={testId}>
      {translate(locale, `amendments.status.${status}`)}
    </Badge>
  );
}

const intl = (locale: TranslationLocale) => (locale === 'fr' ? 'fr-FR' : 'en-GB');

export function formatDateTime(locale: TranslationLocale, iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(intl(locale), { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Luxembourg' }).format(date);
}

/** A day "YYYY-MM-DD" (00:00 UTC of the Luxembourg day) or an instant → "4 déc. 2026". */
export function formatDay(locale: TranslationLocale, value: string | null | undefined): string {
  if (!value) return '';
  const isDay = /^\d{4}-\d{2}-\d{2}$/.test(value);
  const date = new Date(isDay ? `${value}T00:00:00.000Z` : value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(intl(locale), { dateStyle: 'medium', timeZone: isDay ? 'UTC' : 'Europe/Luxembourg' }).format(date);
}

/** Thumbnails of project media (302 to a presigned thumb, ≤ 300 s); an item without a thumbnail yet is skipped. */
export function MediaThumbs({ projectId, ids, alt, testId }: { projectId: string; ids: readonly string[]; alt: (index: number) => string; testId?: string }) {
  if (ids.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-2" data-testid={testId}>
      {ids.map((id, index) => (
        <MediaThumb key={id} src={`/api/projects/${projectId}/media/${id}/file?variant=thumb`} alt={alt(index + 1)} />
      ))}
    </ul>
  );
}

function MediaThumb({ src, alt }: { src: string; alt: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return (
    <li>
      {/* eslint-disable-next-line @next/next/no-img-element -- presigned private thumbnail (302), explicit size, lazy */}
      <img src={src} alt={alt} width={64} height={64} loading="lazy" decoding="async" onError={() => setFailed(true)} className="size-16 rounded-md bg-muted object-cover" />
    </li>
  );
}
