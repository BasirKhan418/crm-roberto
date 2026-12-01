'use client';

import { useMemo } from 'react';

import { CustomFieldInput } from '@/components/custom-fields/CustomFieldInput';
import { useLocale } from '@/components/providers/locale-provider';
import { useCustomFields } from '@/hooks/useCustomFields';
import type { CustomFieldEntity, CustomFieldValue, CustomFieldValues } from '@/lib/custom-fields/constants';
import { translate } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';

export type CustomFieldErrors = Record<string, string>;

/**
 * Maps a 400 payload (buildValidationError shape) to `{ <key>: message }` for paths `customFields.<key>`.
 * Returns null when the payload has no custom-field error.
 */
export function extractCustomFieldErrors(payload: unknown): CustomFieldErrors | null {
  const errors = (payload as { errors?: Array<{ field?: string; message?: string }> } | null)?.errors;
  if (!Array.isArray(errors)) return null;
  const out: CustomFieldErrors = {};
  for (const error of errors) {
    const match = typeof error?.field === 'string' ? /^customFields\.([a-z][a-z0-9_]{1,39})/.exec(error.field) : null;
    if (match && !out[match[1]]) out[match[1]] = error.message || 'customFields.invalid';
  }
  return Object.keys(out).length > 0 ? out : null;
}

/** Thrown by forms when the API answered 400 with custom-field errors (so the caller can keep the dialog open). */
export class CustomFieldValidationError extends Error {
  constructor(
    message: string,
    readonly fieldErrors: CustomFieldErrors
  ) {
    super(message);
  }
}

type CustomFieldsSectionProps = {
  entity: CustomFieldEntity;
  value: CustomFieldValues;
  onChange: (next: CustomFieldValues) => void;
  errors?: CustomFieldErrors | null;
  disabled?: boolean;
  className?: string;
  /** Show the "Additional information" heading (default true). */
  showTitle?: boolean;
};

/**
 * M02/F3: renders the entity's active `showInForm` definitions in order, in a responsive 2-column grid
 * (1 column below 640px). Renders nothing while loading, on error or when the entity has no such field,
 * so existing forms keep working unchanged.
 */
export function CustomFieldsSection({ entity, value, onChange, errors, disabled, className, showTitle = true }: CustomFieldsSectionProps) {
  const { locale } = useLocale();
  const { definitions } = useCustomFields(entity);
  const visible = useMemo(
    () => definitions.filter((def) => def.showInForm !== false && !def.archivedAt).sort((a, b) => (a.order ?? 0) - (b.order ?? 0)),
    [definitions]
  );

  if (visible.length === 0) return null;

  return (
    <section className={cn('space-y-3', className)} data-testid={`cf-section-${entity}`} aria-label={translate(locale, 'customFields.ui.sectionTitle')}>
      {showTitle ? <h4 className="text-sm font-semibold">{translate(locale, 'customFields.ui.sectionTitle')}</h4> : null}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {visible.map((definition) => (
          <CustomFieldInput
            key={definition.key}
            definition={definition}
            value={value[definition.key]}
            locale={locale}
            disabled={disabled}
            error={errors?.[definition.key] ?? null}
            idPrefix={`cf-${entity}`}
            onChange={(next: CustomFieldValue) => onChange({ ...value, [definition.key]: next })}
          />
        ))}
      </div>
    </section>
  );
}
