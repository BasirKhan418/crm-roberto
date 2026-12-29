'use client';

import Link from 'next/link';

import { CheckIcon } from 'lucide-react';

import { useLocale } from '@/components/providers/locale-provider';
import { translate } from '@/lib/i18n/messages';
import { tenderSteps, type TenderStepInput, type TenderStepKey } from '@/lib/tenders/steps';
import { cn } from '@/lib/utils';

/**
 * Client report 28 Dec 2026: Importer → Vérifier → Chiffrer → Prévisualiser → Envoyer, on the review and on the
 * pricing screen. A step the user can go to is a link or a button; its state is written for screen readers too.
 */
export function TenderSteps({
  input,
  links,
  actions,
  className,
}: {
  input: TenderStepInput;
  links?: Partial<Record<TenderStepKey, string>>;
  actions?: Partial<Record<TenderStepKey, (() => void) | undefined>>;
  className?: string;
}) {
  const { locale } = useLocale();
  const t = (key: string) => translate(locale, `tenderResponse.respond.${key}`);
  const steps = tenderSteps(input);
  return (
    <nav aria-label={t('stepsLabel')} className={cn('relative overflow-x-auto', className)} data-testid="tender-steps">
      <ol className="flex min-w-max items-center gap-1 text-sm sm:gap-2">
        {steps.map((step, index) => {
          const current = step.state === 'current';
          const body = (
            <>
              <span
                className={cn(
                  'flex size-6 shrink-0 items-center justify-center rounded-full border text-xs font-semibold',
                  step.state === 'done' && 'border-emerald-600 bg-emerald-700 text-white',
                  current && 'border-primary bg-primary text-primary-foreground',
                  step.state === 'todo' && 'border-input text-muted-foreground',
                )}
                aria-hidden
              >
                {step.state === 'done' ? <CheckIcon className="size-3.5" /> : index + 1}
              </span>
              {/* On a phone the current step is named, the others keep their number: all five are on screen. */}
              <span className={cn('whitespace-nowrap', current ? 'font-semibold text-foreground' : 'sr-only text-muted-foreground sm:not-sr-only')}>{t(`steps.${step.key}`)}</span>
              <span className="sr-only">{`(${t(`stepStates.${step.state}`)})`}</span>
            </>
          );
          const shape = 'inline-flex min-h-9 items-center gap-1.5 rounded-full px-1.5 py-1';
          const interactive = `${shape} hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none`;
          const href = links?.[step.key];
          const action = actions?.[step.key];
          return (
            <li key={step.key} className="flex items-center gap-1 sm:gap-2" aria-current={current ? 'step' : undefined} data-testid={`tender-step-${step.key}`} data-state={step.state}>
              {index > 0 ? <span className={cn('h-px w-3 sm:w-6', step.state === 'todo' ? 'bg-border' : 'bg-emerald-600')} aria-hidden /> : null}
              {href ? (
                <Link href={href} className={interactive}>
                  {body}
                </Link>
              ) : action ? (
                <button type="button" onClick={action} className={interactive}>
                  {body}
                </button>
              ) : (
                <span className={shape}>{body}</span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
