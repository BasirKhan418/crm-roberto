'use client';

import { AlertTriangleIcon } from 'lucide-react';

import type { OcrWarning } from '@/lib/expenses/ocr-document-check';
import { translate, type TranslationLocale } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';

/** « Le nom lu sur le document (X) n’est pas celui du fournisseur choisi (Y). » */
export function ocrWarningText(locale: TranslationLocale, warning: OcrWarning): string {
  const t = (key: string, vars?: Record<string, string>) => translate(locale, `purchasing.ocrWarnings.${key}`, vars);
  if (warning.code === 'issuer_mismatch') {
    return warning.read ? t('issuer_mismatch', { read: warning.read, supplier: warning.supplier ?? '' }) : t('issuer_not_found', { supplier: warning.supplier ?? '' });
  }
  if (warning.code === 'issuer_is_own_company') return t('issuer_is_own_company', { read: warning.read ?? '' });
  if (warning.code === 'amount_mismatch') return t('amount_mismatch', { order: warning.order ?? '' });
  return t(warning.code);
}

/** Client report 27 Dec 2026 BUG-08: what does not look right on a scanned supplier document. */
export function OcrWarnings({ locale, warnings, className, testId = 'ocr-warnings' }: { locale: TranslationLocale; warnings: readonly OcrWarning[] | null | undefined; className?: string; testId?: string }) {
  if (!warnings || warnings.length === 0) return null;
  return (
    <div className={cn('flex items-start gap-2 rounded-lg border border-amber-400 bg-amber-50 p-2.5 text-xs text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100', className)} role="alert" data-testid={testId}>
      <AlertTriangleIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="min-w-0 space-y-1">
        <p className="font-semibold">{translate(locale, 'purchasing.ocrWarnings.title')}</p>
        <ul className="list-disc space-y-0.5 pl-4 [overflow-wrap:anywhere]">
          {warnings.map((warning) => (
            <li key={warning.code} data-testid={`ocr-warning-${warning.code}`}>
              {ocrWarningText(locale, warning)}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
