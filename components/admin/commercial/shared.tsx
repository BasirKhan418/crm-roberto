'use client';

/**
 * M09/F3 + F4: small building blocks shared by the Super Admin commercial screens (status badge, usage bar, labelled
 * input with its inline error). Text never uses opacity (00-GROUND-RULES §5 contrast trap).
 */
import type { ReactNode } from 'react';

import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { TONE_CLASSES } from '@/components/settings/modules/ModulesPlanCard';
import { cn } from '@/lib/utils';
import type { FieldError as FieldErrorCode } from '@/lib/modules/admin-commercial-ui';
import { licenceStatusTone } from '@/lib/modules/modules-page';
import { usageRatio } from '@/lib/modules/admin-commercial-ui';
import type { CommercialMessages } from '@/components/admin/commercial/messages';

/**
 * M10/F2: one colour per licence status across the product: the Super Admin badge uses the same tone helper and
 * classes as the company's Settings → Modules plan card (cancelled was slate here and red there).
 */
export function LicenceStatusBadge({ status, t }: { status: string | null; t: CommercialMessages }) {
  const key = (status ?? 'legacy') as keyof CommercialMessages['statuses'];
  return (
    <span className={cn('inline-flex shrink-0 items-center rounded-full border px-2.5 py-0.5 text-xs font-medium', TONE_CLASSES[licenceStatusTone(status)])}>
      {t.statuses[key] ?? key}
    </span>
  );
}

/** "3 of 10" + a bar (red at ≥ 90 %); unlimited → just the used value + "Unlimited". */
export function UsageBar({ used, limit, unit, label, t }: { used: number; limit: number | null; unit?: string; label: string; t: CommercialMessages }) {
  const { percent, tone } = usageRatio(used, limit);
  const suffix = unit ? ` ${unit}` : '';
  const text = limit === null ? `${used}${suffix} · ${t.common.unlimited}` : t.subscriptions.usageOf(`${used}${suffix}`, `${limit}${suffix}`);
  return (
    <div className="min-w-24 space-y-1">
      <div className="text-xs text-slate-700 dark:text-slate-300">{text}</div>
      {percent !== null ? (
        <div
          role="progressbar"
          aria-label={label}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800"
        >
          <div className={cn('h-full rounded-full', tone === 'danger' ? 'bg-red-600' : 'bg-blue-600')} style={{ width: `${percent}%` }} />
        </div>
      ) : null}
    </div>
  );
}

export function InlineFieldError({ id, error, t }: { id: string; error?: FieldErrorCode | string | null; t: CommercialMessages }) {
  if (!error) return null;
  const text = error === 'invalid' || error === 'range' || error === 'required' ? t.fieldErrors[error] : error;
  return (
    <p id={id} className="text-xs font-medium text-red-700 dark:text-red-300">
      {text}
    </p>
  );
}

/** Label (htmlFor + id) + Input + hint + inline error (aria-invalid / aria-describedby). */
export function TextField({
  id,
  label,
  value,
  onChange,
  error,
  hint,
  t,
  type = 'text',
  inputMode,
  disabled,
  placeholder,
  testId,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: FieldErrorCode | string | null;
  hint?: ReactNode;
  t: CommercialMessages;
  type?: 'text' | 'date' | 'search';
  inputMode?: 'decimal' | 'numeric' | 'text';
  disabled?: boolean;
  placeholder?: string;
  testId?: string;
}) {
  const describedBy = [hint ? `${id}-hint` : null, error ? `${id}-error` : null].filter(Boolean).join(' ') || undefined;
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type={type}
        inputMode={inputMode}
        value={value}
        disabled={disabled}
        placeholder={placeholder}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        onChange={(event) => onChange(event.target.value)}
        className="h-10"
        data-testid={testId}
      />
      {hint ? (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      ) : null}
      <InlineFieldError id={`${id}-error`} error={error} t={t} />
    </div>
  );
}

/** Server field errors (i18n keys already resolved) merged over the client ones. */
export function firstError(fieldErrors: Record<string, string[]>, field: string): string | null {
  return fieldErrors[field]?.[0] ?? null;
}
