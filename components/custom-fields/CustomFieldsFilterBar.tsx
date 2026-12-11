'use client';

import { useMemo, useState } from 'react';

import { ChevronDown, FilterX, SlidersHorizontal } from 'lucide-react';

import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { WorkflowStepFilterChip, useWorkflowStepColumn } from '@/components/workflows/WorkflowStepColumn';
import { useCustomFields, type CustomFieldDefinitionItem } from '@/hooks/useCustomFields';
import type { CustomFieldFiltersApi } from '@/hooks/useCustomFieldFilters';
import type { CustomFieldEntity } from '@/lib/custom-fields/constants';
import { formatCustomValue, isIsoDate, optionLabel } from '@/lib/custom-fields/values';
import { translate } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';

type Locale = 'en' | 'fr';
const NUMBER = /^-?\d+(\.\d+)?$/;

function labelOf(def: CustomFieldDefinitionItem, locale: Locale) {
  return def.label?.[locale] || def.label?.en || def.key;
}

/** Short summary of the active filter shown on the chip. */
function summary(def: CustomFieldDefinitionItem, filters: Record<string, string>, locale: Locale): string | null {
  const eq = filters[def.key];
  const min = filters[`${def.key}.min`];
  const max = filters[`${def.key}.max`];
  if (def.type === 'list' && eq) return eq.split(',').map((value) => optionLabel(def, value, locale)).join(', ');
  if (def.type === 'boolean' && eq) return formatCustomValue(def, eq === 'true', locale);
  if (def.type === 'text' && eq) return `“${eq}”`;
  if (min || max) {
    const show = (value: string | undefined) =>
      value === undefined ? '…' : def.type === 'date' ? formatCustomValue(def, value, locale) : value;
    return `${show(min)} – ${show(max)}`;
  }
  return null;
}

/** Text / number / date input that only commits valid values (invalid ones stay local and are not sent). */
function CommitInput({
  value,
  onCommit,
  kind,
  placeholder,
  ariaLabel,
  testId,
}: {
  value: string | undefined;
  onCommit: (next: string | null) => void;
  kind: 'text' | 'number' | 'date';
  placeholder?: string;
  ariaLabel: string;
  testId?: string;
}) {
  const [draft, setDraft] = useState(value ?? '');
  const [synced, setSynced] = useState(value);
  // Reset the local draft when the committed value changes from outside (e.g. "Clear filters").
  if (synced !== value) {
    setSynced(value);
    if ((value ?? '') !== draft.trim().replace(',', '.')) setDraft(value ?? '');
  }
  return (
    <Input
      type={kind === 'date' ? 'date' : 'text'}
      inputMode={kind === 'number' ? 'decimal' : undefined}
      value={draft}
      placeholder={placeholder}
      aria-label={ariaLabel}
      data-testid={testId}
      className="h-9"
      onChange={(event) => {
        const raw = event.target.value;
        setDraft(raw);
        const trimmed = raw.trim().replace(',', '.');
        if (trimmed === '') return onCommit(null);
        if (kind === 'number' && !NUMBER.test(trimmed)) return;
        if (kind === 'date' && !isIsoDate(trimmed)) return;
        onCommit(kind === 'text' ? raw.trim().slice(0, 100) : trimmed);
      }}
    />
  );
}

function FilterControl({ def, api, locale }: { def: CustomFieldDefinitionItem; api: CustomFieldFiltersApi; locale: Locale }) {
  const label = labelOf(def, locale);
  const t = (key: string) => translate(locale, `customFields.ui.${key}`);
  switch (def.type) {
    case 'list': {
      const selected = (api.filters[def.key] ?? '').split(',').filter(Boolean);
      return (
        <div role="group" aria-label={label} className="max-h-64 space-y-2 overflow-y-auto">
          {(def.options ?? []).map((option) => {
            const id = `cf-filter-${def.key}-${option.value}`;
            const checked = selected.includes(option.value);
            return (
              <div key={option.value} className="flex items-center gap-2">
                <Checkbox
                  id={id}
                  checked={checked}
                  data-testid={`cf-filter-${def.key}-option-${option.value}`}
                  onCheckedChange={(next) => {
                    const values = next ? [...selected, option.value] : selected.filter((item) => item !== option.value);
                    api.setParam(def.key, values.length > 0 ? values.join(',') : null);
                  }}
                />
                <Label htmlFor={id} className="text-sm font-normal">
                  {optionLabel(def, option.value, locale)}
                </Label>
              </div>
            );
          })}
        </div>
      );
    }
    case 'boolean': {
      const current = api.filters[def.key] ?? '';
      const choices: Array<{ value: string; text: string }> = [
        { value: '', text: t('any') },
        { value: 'true', text: t('yes') },
        { value: 'false', text: t('no') },
      ];
      return (
        <div role="radiogroup" aria-label={label} className="flex gap-1">
          {choices.map((choice) => (
            <Button
              key={choice.value || 'any'}
              type="button"
              size="sm"
              role="radio"
              aria-checked={current === choice.value}
              variant={current === choice.value ? 'default' : 'outline'}
              data-testid={`cf-filter-${def.key}-${choice.value || 'any'}`}
              onClick={() => api.setParam(def.key, choice.value || null)}
            >
              {choice.text}
            </Button>
          ))}
        </div>
      );
    }
    case 'text':
      return (
        <CommitInput
          kind="text"
          value={api.filters[def.key]}
          placeholder={t('contains')}
          ariaLabel={label}
          testId={`cf-filter-${def.key}-text`}
          onCommit={(next) => api.setParam(def.key, next)}
        />
      );
    default: {
      const kind = def.type === 'date' ? 'date' : 'number';
      const lowLabel = def.type === 'date' ? t('from') : t('min');
      const highLabel = def.type === 'date' ? t('to') : t('max');
      return (
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1">
            <span className="text-xs text-muted-foreground">{lowLabel}</span>
            <CommitInput
              kind={kind}
              value={api.filters[`${def.key}.min`]}
              ariaLabel={`${label} – ${lowLabel}`}
              testId={`cf-filter-${def.key}-min`}
              onCommit={(next) => api.setParam(`${def.key}.min`, next)}
            />
          </div>
          <div className="space-y-1">
            <span className="text-xs text-muted-foreground">{highLabel}</span>
            <CommitInput
              kind={kind}
              value={api.filters[`${def.key}.max`]}
              ariaLabel={`${label} – ${highLabel}`}
              testId={`cf-filter-${def.key}-max`}
              onCommit={(next) => api.setParam(`${def.key}.max`, next)}
            />
          </div>
        </div>
      );
    }
  }
}

/**
 * M02/F3: one chip + popover per filterable definition, producing `cf.<key>` params through
 * useCustomFieldFilters (URL-synced, debounced 300 ms). M02/F6: plus a Step chip (`workflowStep`) when the
 * entity has an active workflow. Renders nothing when there is neither.
 */
export function CustomFieldsFilterBar({ entity, api, className, hideStepFilter = false }: { entity: CustomFieldEntity; api: CustomFieldFiltersApi; className?: string; /** The page already filters by step. */ hideStepFilter?: boolean }) {
  const { locale } = useLocale();
  const { definitions } = useCustomFields(entity);
  const filterable = useMemo(
    () => definitions.filter((def) => def.filterable && !def.archivedAt).sort((a, b) => (a.order ?? 0) - (b.order ?? 0)),
    [definitions]
  );

  const workflow = useWorkflowStepColumn(entity);

  if (filterable.length === 0 && (!workflow || hideStepFilter)) return null;

  return (
    <div className={cn('flex flex-wrap items-center gap-2', className)} data-testid={`cf-filter-bar-${entity}`}>
      <span className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground">
        <SlidersHorizontal className="size-3.5" aria-hidden />
        {translate(locale, 'customFields.ui.filters')}
      </span>
      {workflow && !hideStepFilter ? <WorkflowStepFilterChip workflow={workflow} api={api} /> : null}
      {filterable.map((def) => {
        const active = summary(def, api.filters, locale);
        return (
          <Popover key={def.key}>
            <PopoverTrigger asChild>
              <Button
                type="button"
                size="sm"
                variant={active ? 'secondary' : 'outline'}
                className={cn('h-8 max-w-full rounded-full', active && 'border-primary/40')}
                data-testid={`cf-filter-${def.key}`}
              >
                <span className="truncate">
                  {labelOf(def, locale)}
                  {active ? `: ${active}` : ''}
                </span>
                <ChevronDown className="size-3.5 shrink-0" aria-hidden />
              </Button>
            </PopoverTrigger>
            <PopoverContent>
              <p className="mb-2 text-sm font-medium">{labelOf(def, locale)}</p>
              <FilterControl def={def} api={api} locale={locale} />
            </PopoverContent>
          </Popover>
        );
      })}
      {api.activeCount > 0 ? (
        <Button type="button" size="sm" variant="ghost" className="h-8" onClick={api.clear} data-testid="cf-filter-clear">
          <FilterX className="size-3.5" aria-hidden />
          {translate(locale, 'customFields.ui.clearFilters')}
        </Button>
      ) : null}
    </div>
  );
}
