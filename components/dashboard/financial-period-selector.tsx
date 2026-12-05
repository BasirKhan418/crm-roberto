'use client';

import { useId, useMemo } from 'react';

import { useLocale } from '@/components/providers/locale-provider';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { getDefaultFinancialPeriodSelection, type FinancialPeriodKind, type FinancialPeriodSelection } from '@/lib/financial-periods';

type FinancialPeriodSelectorProps = {
  value: FinancialPeriodSelection;
  onChange: (nextValue: FinancialPeriodSelection) => void;
};

function buildPeriodDefaults(kind: FinancialPeriodKind): FinancialPeriodSelection {
  const now = new Date();
  const defaults = getDefaultFinancialPeriodSelection(now);

  if (kind === 'quarter') {
    return {
      kind,
      year: now.getUTCFullYear(),
      quarter: Math.floor(now.getUTCMonth() / 3) + 1,
    };
  }

  if (kind === 'year') {
    return {
      kind,
      year: now.getUTCFullYear(),
    };
  }

  if (kind === 'custom') {
    const isoDate = now.toISOString().slice(0, 10);
    return {
      kind,
      startDate: isoDate,
      endDate: isoDate,
    };
  }

  return {
    kind,
    year: defaults.year,
    month: defaults.month,
  };
}

export function FinancialPeriodSelector({ value, onChange }: FinancialPeriodSelectorProps) {
  const { locale } = useLocale();
  // Every visual caption is a <label> bound to its control (axe `label` / `button-name`); useId keeps ids unique
  // when a page renders more than one selector.
  const baseId = useId();
  const ids = { kind: `${baseId}-kind`, month: `${baseId}-month`, quarter: `${baseId}-quarter`, year: `${baseId}-year`, start: `${baseId}-start`, end: `${baseId}-end` };
  const t = {
    en: {
      period: 'Period',
      month: 'Month',
      quarter: 'Quarter',
      year: 'Year',
      custom: 'Custom',
      yearLabel: 'Year',
      quarterLabel: 'Quarter',
      startDate: 'Start date',
      endDate: 'End date',
    },
    fr: {
      period: 'Periode',
      month: 'Mois',
      quarter: 'Trimestre',
      year: 'Annee',
      custom: 'Personnalisee',
      yearLabel: 'Annee',
      quarterLabel: 'Trimestre',
      startDate: 'Date debut',
      endDate: 'Date fin',
    },
  }[locale];

  const monthLabels = useMemo(
    () =>
      Array.from({ length: 12 }, (_, monthIndex) => ({
        value: monthIndex + 1,
        label: new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', {
          month: 'long',
          timeZone: 'UTC',
        }).format(new Date(Date.UTC(2026, monthIndex, 1))),
      })),
    [locale]
  );

  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(8rem,1fr))] gap-3">
      <div className="space-y-1">
        <Label htmlFor={ids.kind} className="text-[11px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">{t.period}</Label>
        <Select
          value={value.kind}
          onValueChange={(nextValue) => onChange(buildPeriodDefaults(nextValue as FinancialPeriodKind))}
        >
          <SelectTrigger id={ids.kind} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="month">{t.month}</SelectItem>
            <SelectItem value="quarter">{t.quarter}</SelectItem>
            <SelectItem value="year">{t.year}</SelectItem>
            <SelectItem value="custom">{t.custom}</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {value.kind === 'month' ? (
        <>
          <div className="space-y-1">
            <Label htmlFor={ids.month} className="text-[11px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">{t.month}</Label>
            <Select
              value={String(value.month ?? getDefaultFinancialPeriodSelection().month ?? 1)}
              onValueChange={(nextValue) => onChange({ ...value, month: Number(nextValue) })}
            >
              <SelectTrigger id={ids.month} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {monthLabels.map((month) => (
                  <SelectItem key={month.value} value={String(month.value)}>
                    {month.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor={ids.year} className="text-[11px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">{t.yearLabel}</Label>
            <Input
              id={ids.year}
              type="number"
              inputMode="numeric"
              min={2000}
              max={9999}
              value={String(value.year ?? new Date().getUTCFullYear())}
              onChange={(event) => onChange({ ...value, year: Number(event.target.value || new Date().getUTCFullYear()) })}
            />
          </div>
        </>
      ) : null}

      {value.kind === 'quarter' ? (
        <>
          <div className="space-y-1">
            <Label htmlFor={ids.quarter} className="text-[11px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">{t.quarterLabel}</Label>
            <Select
              value={String(value.quarter ?? 1)}
              onValueChange={(nextValue) => onChange({ ...value, quarter: Number(nextValue) })}
            >
              <SelectTrigger id={ids.quarter} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="1">Q1</SelectItem>
                <SelectItem value="2">Q2</SelectItem>
                <SelectItem value="3">Q3</SelectItem>
                <SelectItem value="4">Q4</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor={ids.year} className="text-[11px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">{t.yearLabel}</Label>
            <Input
              id={ids.year}
              type="number"
              inputMode="numeric"
              min={2000}
              max={9999}
              value={String(value.year ?? new Date().getUTCFullYear())}
              onChange={(event) => onChange({ ...value, year: Number(event.target.value || new Date().getUTCFullYear()) })}
            />
          </div>
        </>
      ) : null}

      {value.kind === 'year' ? (
        <div className="space-y-1">
          <Label htmlFor={ids.year} className="text-[11px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">{t.yearLabel}</Label>
          <Input
            id={ids.year}
            type="number"
            inputMode="numeric"
            min={2000}
            max={9999}
            value={String(value.year ?? new Date().getUTCFullYear())}
            onChange={(event) => onChange({ ...value, year: Number(event.target.value || new Date().getUTCFullYear()) })}
          />
        </div>
      ) : null}

      {value.kind === 'custom' ? (
        <>
          <div className="space-y-1">
            <Label htmlFor={ids.start} className="text-[11px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">{t.startDate}</Label>
            <Input
              id={ids.start}
              type="date"
              value={value.startDate ?? ''}
              onChange={(event) => onChange({ ...value, startDate: event.target.value })}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor={ids.end} className="text-[11px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">{t.endDate}</Label>
            <Input
              id={ids.end}
              type="date"
              value={value.endDate ?? ''}
              onChange={(event) => onChange({ ...value, endDate: event.target.value })}
            />
          </div>
        </>
      ) : null}
    </div>
  );
}