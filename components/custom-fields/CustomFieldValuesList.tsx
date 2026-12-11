'use client';

import { useMemo } from 'react';

import { useLocale } from '@/components/providers/locale-provider';
import { useCustomFields } from '@/hooks/useCustomFields';
import type { CustomFieldEntity } from '@/lib/custom-fields/constants';
import { formatCustomValue } from '@/lib/custom-fields/values';
import { translate } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';

/**
 * M02/F3: read-only custom values on a detail page. Archived definitions are included, so a value saved
 * before a field was archived is still shown. Renders nothing when the record has no value.
 */
export function CustomFieldValuesList({ entity, values, className, showEmpty = false }: { entity: CustomFieldEntity; values: Record<string, unknown> | null | undefined; className?: string; /** Also list the active fields nobody filled in. */ showEmpty?: boolean }) {
  const { locale } = useLocale();
  const { definitions } = useCustomFields(entity, { includeArchived: true });
  const rows = useMemo(
    () =>
      [...definitions]
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
        .map((def) => ({ def, text: formatCustomValue(def, values?.[def.key], locale) }))
        .filter((row) => row.text || (showEmpty && !row.def.archivedAt)),
    [definitions, values, locale, showEmpty]
  );

  if (rows.length === 0) return null;

  return (
    <section className={cn('space-y-2', className)} data-testid={`cf-values-${entity}`}>
      <h3 className="text-sm font-semibold">{translate(locale, 'customFields.ui.sectionTitle')}</h3>
      <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
        {rows.map(({ def, text }) => (
          <div key={def.key} className="min-w-0" data-testid={`cf-value-${def.key}`}>
            <dt className="text-xs text-muted-foreground">{def.label?.[locale] || def.label?.en || def.key}</dt>
            <dd className="break-words font-medium">{text || '—'}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
