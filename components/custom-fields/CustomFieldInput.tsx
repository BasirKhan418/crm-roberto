'use client';

import { useId } from 'react';

import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import type { AmountUnitValue, CustomFieldDefinitionLike, CustomFieldValue } from '@/lib/custom-fields/constants';
import { allowedUnitsOf, optionLabel } from '@/lib/custom-fields/values';
import { resolveTranslatedText, translate } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';

type Locale = 'en' | 'fr';

export type CustomFieldInputProps = {
  definition: CustomFieldDefinitionLike;
  value: CustomFieldValue | undefined;
  onChange: (value: CustomFieldValue) => void;
  locale: Locale;
  error?: string | null;
  disabled?: boolean;
  /** Prefix for element ids (several forms on one page). */
  idPrefix?: string;
};

function toNumber(raw: string): number | null {
  if (raw.trim() === '') return null;
  const parsed = Number(raw.replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : null;
}

function stepOf(decimals: number | undefined): string {
  const places = decimals ?? 2;
  return places <= 0 ? '1' : `0.${'0'.repeat(places - 1)}1`;
}

/**
 * M02/F3: one custom field with the right control for its type. Controlled (value / onChange), so it
 * works with react-hook-form's Controller. Server error keys (customFields.*) are translated here.
 */
export function CustomFieldInput({ definition, value, onChange, locale, error, disabled, idPrefix = 'cf' }: CustomFieldInputProps) {
  const reactId = useId();
  const id = `${idPrefix}-${definition.key}-${reactId}`;
  const label = definition.label?.[locale] || definition.label?.en || definition.key;
  const help = definition.helpText?.[locale] || null;
  const errorText = error ? resolveTranslatedText(locale, error.startsWith('__i18n__:') ? error : `__i18n__:${error}`, error) : null;
  const describedBy = [help ? `${id}-help` : null, errorText ? `${id}-error` : null].filter(Boolean).join(' ') || undefined;
  const testId = `cf-input-${definition.key}`;
  const common = { 'aria-invalid': errorText ? true : undefined, 'aria-describedby': describedBy } as const;

  let control: React.ReactNode;
  switch (definition.type) {
    case 'number':
      control = (
        <Input
          id={id}
          type="number"
          inputMode="decimal"
          step={stepOf(definition.decimals)}
          value={typeof value === 'number' ? String(value) : ''}
          onChange={(event) => onChange(toNumber(event.target.value))}
          disabled={disabled}
          data-testid={testId}
          {...common}
        />
      );
      break;
    case 'date':
      control = (
        <Input
          id={id}
          type="date"
          value={typeof value === 'string' ? value : ''}
          onChange={(event) => onChange(event.target.value || null)}
          disabled={disabled}
          data-testid={testId}
          {...common}
        />
      );
      break;
    case 'boolean':
      control = (
        <div className="flex h-9 items-center gap-2">
          <Switch id={id} checked={value === true} onCheckedChange={(checked) => onChange(checked)} disabled={disabled} data-testid={testId} {...common} />
          <span className="text-sm text-muted-foreground">{translate(locale, value === true ? 'customFields.ui.yes' : 'customFields.ui.no')}</span>
        </div>
      );
      break;
    case 'list': {
      const options = (definition.options ?? []).filter((option) => !option.archived || (Array.isArray(value) ? value.includes(option.value) : value === option.value));
      if (definition.multiple) {
        const selected = Array.isArray(value) ? value : [];
        control = (
          <div role="group" aria-labelledby={`${id}-label`} className="flex flex-wrap gap-x-4 gap-y-2 py-1" data-testid={testId} {...common}>
            {options.map((option) => {
              const optionId = `${id}-${option.value}`;
              const checked = selected.includes(option.value);
              return (
                <div key={option.value} className="flex items-center gap-2">
                  <Checkbox
                    id={optionId}
                    checked={checked}
                    disabled={disabled}
                    onCheckedChange={(next) => {
                      const nextValues = next ? [...selected, option.value] : selected.filter((item) => item !== option.value);
                      onChange(nextValues.length > 0 ? nextValues : null);
                    }}
                  />
                  <Label htmlFor={optionId} className="text-sm font-normal">
                    {optionLabel(definition, option.value, locale)}
                  </Label>
                </div>
              );
            })}
          </div>
        );
      } else {
        control = (
          <div className="flex items-center gap-2">
            <Select value={typeof value === 'string' ? value : ''} onValueChange={(next) => onChange(next || null)} disabled={disabled}>
              <SelectTrigger id={id} className="w-full" data-testid={testId} {...common}>
                <SelectValue placeholder={translate(locale, 'customFields.ui.choose')} />
              </SelectTrigger>
              <SelectContent>
                {options.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {optionLabel(definition, option.value, locale)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {typeof value === 'string' && value && !definition.required && !disabled ? (
              <button type="button" className="shrink-0 text-xs text-muted-foreground underline-offset-2 hover:underline" onClick={() => onChange(null)}>
                {translate(locale, 'customFields.ui.clear')}
              </button>
            ) : null}
          </div>
        );
      }
      break;
    }
    case 'amount_unit': {
      const amount = value && typeof value === 'object' && !Array.isArray(value) ? (value as AmountUnitValue) : null;
      const units = allowedUnitsOf(definition);
      const unit = amount?.unit || definition.unit || units[0] || '';
      control = (
        <div className="flex items-center gap-2">
          <Input
            id={id}
            type="number"
            inputMode="decimal"
            step={stepOf(definition.decimals)}
            className="min-w-0 flex-1"
            value={amount && typeof amount.value === 'number' ? String(amount.value) : ''}
            onChange={(event) => {
              const next = toNumber(event.target.value);
              onChange(next === null ? null : { value: next, unit });
            }}
            disabled={disabled}
            data-testid={testId}
            {...common}
          />
          {units.length > 1 ? (
            <Select value={unit} onValueChange={(nextUnit) => onChange(amount ? { value: amount.value, unit: nextUnit } : null)} disabled={disabled || !amount}>
              <SelectTrigger className="w-24 shrink-0" aria-label={`${label} – ${translate(locale, 'customFields.ui.unit')}`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {units.map((item) => (
                  <SelectItem key={item} value={item}>
                    {item}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <span className="shrink-0 text-sm text-muted-foreground">{unit}</span>
          )}
        </div>
      );
      break;
    }
    default:
      control = (
        <Input
          id={id}
          value={typeof value === 'string' ? value : ''}
          maxLength={2000}
          onChange={(event) => onChange(event.target.value === '' ? null : event.target.value)}
          disabled={disabled}
          data-testid={testId}
          {...common}
        />
      );
  }

  return (
    <div className="space-y-1.5">
      <Label id={`${id}-label`} htmlFor={definition.type === 'list' && definition.multiple ? undefined : id} className="text-sm">
        {label}
        {definition.required ? (
          <span className="text-destructive" aria-hidden>
            {' '}
            *
          </span>
        ) : null}
      </Label>
      {control}
      {help ? (
        <p id={`${id}-help`} className="text-xs text-muted-foreground">
          {help}
        </p>
      ) : null}
      {errorText ? (
        <p id={`${id}-error`} className={cn('text-xs text-destructive')} role="alert">
          {errorText}
        </p>
      ) : null}
    </div>
  );
}
