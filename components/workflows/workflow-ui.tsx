'use client';

import { CheckIcon } from 'lucide-react';

import { isI18nKey, resolveTranslatedText, translate } from '@/lib/i18n/messages';
import type { LocalizedName } from '@/lib/workflows/constants';
import { cn } from '@/lib/utils';

export type Locale = 'en' | 'fr';

/** `workflow.ui.<key>` in the given locale. */
export function workflowText(locale: Locale) {
  return (key: string, replacements?: Record<string, string | number>) => translate(locale, `workflow.ui.${key}`, replacements);
}

/**
 * Server messages come as `__i18n__:workflow.x` (repository) or a bare `workflow.x` / `validation.x` key
 * (Zod issue messages). Unknown text is shown as is; empty → the fallback.
 */
export function resolveWorkflowMessage(locale: Locale, message: string | null | undefined, fallback: string): string {
  if (!message) return fallback;
  if (isI18nKey(message)) return resolveTranslatedText(locale, message, fallback);
  if (/^[a-zA-Z]+\.[a-zA-Z0-9_.]+$/.test(message)) {
    const text = translate(locale, message);
    return text === message ? fallback : text;
  }
  return message;
}

export function localizedName(name: LocalizedName | null | undefined, locale: Locale): string {
  if (!name) return '';
  return name[locale] || name.en || name.fr || '';
}

/** Badge colours per step colour (text ≥ 4.5:1 on its background in light and dark mode). */
export const STEP_COLOR_CLASSES: Record<string, { badge: string; dot: string }> = {
  gray: { badge: 'border-slate-200 bg-slate-100 text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100', dot: 'bg-slate-500' },
  blue: { badge: 'border-blue-200 bg-blue-50 text-blue-800 dark:border-blue-900 dark:bg-blue-950 dark:text-blue-100', dot: 'bg-blue-600' },
  amber: { badge: 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100', dot: 'bg-amber-500' },
  green: { badge: 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-100', dot: 'bg-emerald-600' },
  red: { badge: 'border-red-200 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-100', dot: 'bg-red-600' },
  purple: { badge: 'border-violet-200 bg-violet-50 text-violet-800 dark:border-violet-900 dark:bg-violet-950 dark:text-violet-100', dot: 'bg-violet-600' },
};

export function stepColorClasses(color: string | null | undefined) {
  return STEP_COLOR_CLASSES[color ?? 'gray'] ?? STEP_COLOR_CLASSES.gray;
}

/** Coloured badge with the step label (the colour is never the only signal: the label is always shown). */
export function WorkflowStepBadge({
  label,
  color,
  className,
  testId,
}: {
  label: string;
  color?: string | null;
  className?: string;
  testId?: string;
}) {
  const colors = stepColorClasses(color);
  return (
    <span
      data-testid={testId}
      className={cn('inline-flex max-w-full items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium', colors.badge, className)}
    >
      <span className={cn('size-1.5 shrink-0 rounded-full', colors.dot)} aria-hidden />
      <span className="truncate">{label}</span>
    </span>
  );
}

/** Steps in order: a horizontal stepper from 640 px, vertical below. `currentKey` highlights a step. */
export function WorkflowStepper({
  steps,
  locale,
  currentKey,
  className,
}: {
  steps: Array<{ key: string; label: LocalizedName; color?: string | null; order?: number; isInitial?: boolean; isFinal?: boolean }>;
  locale: Locale;
  currentKey?: string | null;
  className?: string;
}) {
  const t = workflowText(locale);
  const currentIndex = currentKey ? steps.findIndex((step) => step.key === currentKey) : -1;
  return (
    <ol className={cn('flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center', className)} data-testid="wf-stepper">
      {steps.map((step, index) => {
        const colors = stepColorClasses(step.color);
        const done = currentIndex >= 0 && index < currentIndex;
        const current = index === currentIndex;
        return (
          <li key={`${step.key}-${index}`} className="flex items-center gap-2">
            <span
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium',
                colors.badge,
                current && 'ring-2 ring-ring ring-offset-1 ring-offset-background'
              )}
              aria-current={current ? 'step' : undefined}
            >
              {done ? <CheckIcon className="size-3" aria-hidden /> : <span className={cn('size-1.5 rounded-full', colors.dot)} aria-hidden />}
              {localizedName(step.label, locale) || step.key}
              {step.isInitial ? <span className="sr-only">({t('initial')})</span> : null}
              {step.isFinal ? <span className="sr-only">({t('final')})</span> : null}
            </span>
            {index < steps.length - 1 ? (
              <span className="text-muted-foreground" aria-hidden>
                <span className="sm:hidden">↓</span>
                <span className="hidden sm:inline">→</span>
              </span>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}
