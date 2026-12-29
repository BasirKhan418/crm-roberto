'use client';

/** Client report 27 Dec 2026: mandatory fields of the quote and invoice forms are marked the same way everywhere. */
import { useLocale } from '@/components/providers/locale-provider';

export function RequiredMark() {
  const { locale } = useLocale();
  return (
    <>
      <span aria-hidden className="ml-0.5 text-base leading-none font-bold text-destructive">
        *
      </span>
      <span className="sr-only">{locale === 'fr' ? ' (obligatoire)' : ' (required)'}</span>
    </>
  );
}

/** « * Champs obligatoires », once per form. */
export function RequiredLegend({ className }: { className?: string }) {
  const { locale } = useLocale();
  return (
    <p className={className ?? 'text-xs text-muted-foreground'} data-testid="required-legend">
      <span aria-hidden className="font-bold text-destructive">*</span> {locale === 'fr' ? 'Champs obligatoires' : 'Mandatory fields'}
    </p>
  );
}

/** Field left empty after a refused save: red border and light red background. */
export const FIELD_ERROR_CLASS = 'border-destructive bg-destructive/5 focus-visible:border-destructive focus-visible:ring-destructive/30';
