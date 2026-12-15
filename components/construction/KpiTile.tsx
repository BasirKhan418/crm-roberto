'use client';

/**
 * M08/F3: one clickable dashboard KPI tile. Same visual language as components/ui/KpiCards.tsx (variants, compact
 * card, uppercase label) but built for the dashboard's a11y rules: no opacity or alpha colour on text (axe contrast,
 * 00-GROUND-RULES M05 traps), the accessible name is the visible text (no aria-label → no label-content-name-mismatch),
 * the value is tabular and truncated with a title (never overflows at 360 px), and the colour is never the only signal.
 */
import type { ReactNode } from 'react';

import type { KpiTileVariant } from '@/lib/construction/dashboard-widgets';
import { cn } from '@/lib/utils';

const VARIANTS: Record<KpiTileVariant, { base: string; label: string; value: string }> = {
  default: {
    base: 'border-border bg-card hover:bg-muted/40',
    label: 'text-muted-foreground',
    value: 'text-foreground',
  },
  green: {
    base: 'border-emerald-200 bg-emerald-50 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950 dark:hover:bg-emerald-900',
    label: 'text-emerald-800 dark:text-emerald-200',
    value: 'text-emerald-900 dark:text-emerald-50',
  },
  'red-bold': {
    base: 'border-red-300 border-l-[3px] border-l-red-600 bg-red-50 shadow-md hover:bg-red-100 dark:border-red-800 dark:border-l-red-500 dark:bg-red-950 dark:hover:bg-red-900',
    label: 'text-red-800 dark:text-red-200',
    value: 'text-red-900 dark:text-red-50',
  },
  'orange-bold': {
    base: 'border-amber-300 border-l-[3px] border-l-amber-500 bg-amber-50 shadow-md hover:bg-amber-100 dark:border-amber-800 dark:border-l-amber-500 dark:bg-amber-950 dark:hover:bg-amber-900',
    label: 'text-amber-900 dark:text-amber-200',
    value: 'text-amber-950 dark:text-amber-50',
  },
};

export type KpiTileProps = {
  testId: string;
  label: string;
  value: string;
  /** Full value (2-decimal money) shown as the tooltip of the truncated value. */
  title?: string;
  /** Raw value (count or integer cents) for tests. */
  rawValue: number;
  variant: KpiTileVariant;
  emphasis?: boolean;
  icon?: ReactNode;
  /** Optional visual (the progress ring). */
  adornment?: ReactNode;
  /** Secondary lines (each truncated, with its own testid when it carries an API value). */
  footnotes?: Array<{ key: string; text: string; testId?: string; rawValue?: number }>;
  pressed?: boolean;
  onClick: () => void;
};

export function KpiTile({ testId, label, value, title, rawValue, variant, emphasis = false, icon, adornment, footnotes = [], pressed, onClick }: KpiTileProps) {
  const styles = VARIANTS[variant];
  return (
    <button
      type="button"
      data-testid={testId}
      data-value={rawValue}
      data-variant={variant}
      aria-pressed={pressed}
      onClick={onClick}
      className={cn(
        'flex min-h-16 min-w-0 cursor-pointer flex-col rounded-lg border px-2.5 py-2 text-left shadow-sm transition-colors',
        'focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
        styles.base,
        emphasis && 'ring-1 ring-amber-400/60 dark:ring-amber-500/50',
        pressed && 'ring-2 ring-ring'
      )}
    >
      <span className={cn('flex w-full items-start justify-between gap-1 text-[11px] font-semibold uppercase leading-tight tracking-wide', styles.label)}>
        <span className="min-w-0 wrap-break-word">{label}</span>
        {icon ? (
          <span className="shrink-0" aria-hidden="true">
            {icon}
          </span>
        ) : null}
      </span>
      <span className="mt-1 flex w-full min-w-0 flex-1 items-end justify-between gap-2">
        <span
          className={cn('block min-w-0 truncate font-bold tabular-nums leading-tight', emphasis ? 'text-xl sm:text-2xl' : 'text-lg sm:text-xl', styles.value)}
          title={title ?? value}
        >
          {value}
        </span>
        {adornment}
      </span>
      {footnotes.length > 0 ? (
        <span className={cn('mt-1 flex w-full min-w-0 flex-col text-[11px] font-medium leading-snug tabular-nums', styles.label)}>
          {footnotes.map((line) => (
            <span key={line.key} className="block min-w-0 break-words" title={line.text} data-testid={line.testId} data-value={line.rawValue}>
              {line.text}
            </span>
          ))}
        </span>
      ) : null}
    </button>
  );
}

/** Completed / contract ring (decorative: the percentage is printed as text next to it). */
export function KpiProgressRing({ ratio }: { ratio: number }) {
  const radius = 14;
  const circumference = 2 * Math.PI * radius;
  return (
    <svg viewBox="0 0 36 36" className="size-9 shrink-0 -rotate-90" aria-hidden="true" focusable="false">
      <circle cx="18" cy="18" r={radius} fill="none" strokeWidth="4" className="stroke-muted" />
      <circle
        cx="18"
        cy="18"
        r={radius}
        fill="none"
        strokeWidth="4"
        strokeLinecap="round"
        className="stroke-teal-600 dark:stroke-teal-400"
        strokeDasharray={`${circumference * ratio} ${circumference}`}
      />
    </svg>
  );
}
