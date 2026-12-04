'use client';

import { PlusIcon, Trash2Icon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { Locale } from '@/components/providers/locale-provider';
import { fillPlaceholders, type UnitRow } from '@/lib/templates/template-editor';

import { templateAdminMessages } from './template-admin-text';

/** M09/F5 "Units" tab: editable list of product units (code, EN, FR). */
export function TemplateUnitsTab({
  rows,
  locale,
  errors,
  onChange,
}: {
  rows: UnitRow[];
  locale: Locale;
  errors: Record<string, string>;
  onChange: (rows: UnitRow[]) => void;
}) {
  const t = templateAdminMessages[locale].units;
  const update = (index: number, patch: Partial<UnitRow>) => onChange(rows.map((row, position) => (position === index ? { ...row, ...patch } : row)));
  const errorOf = (index: number) =>
    Object.entries(errors)
      .filter(([path]) => path === `productUnits.${index}` || path.startsWith(`productUnits.${index}.`))
      .map(([, message]) => message);
  const listError = errors.productUnits;

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{t.description}</p>
      {rows.length === 0 ? <p className="text-sm text-muted-foreground">{t.empty}</p> : null}
      <ul className="space-y-2" data-testid="tpl-units">
        {rows.map((row, index) => {
          const rowErrors = errorOf(index);
          return (
            <li key={index} className="space-y-1" data-testid={`tpl-unit-${index}`}>
              <div className="grid gap-2 rounded-md border border-border/50 p-2 sm:grid-cols-[8rem_minmax(0,1fr)_minmax(0,1fr)_2.75rem] sm:border-0 sm:p-0">
                <Input aria-label={`${t.code} ${index + 1}`} data-testid={`tpl-unit-${index}-code`} className="font-mono" maxLength={16} value={row.code} onChange={(event) => update(index, { code: event.target.value })} />
                <Input aria-label={`${t.labelEn} ${index + 1}`} data-testid={`tpl-unit-${index}-en`} maxLength={40} value={row.en} onChange={(event) => update(index, { en: event.target.value })} />
                <Input aria-label={`${t.labelFr} ${index + 1}`} data-testid={`tpl-unit-${index}-fr`} maxLength={40} value={row.fr} onChange={(event) => update(index, { fr: event.target.value })} />
                <Button type="button" variant="ghost" size="icon" className="size-11" aria-label={fillPlaceholders(t.remove, { code: row.code || String(index + 1) })} onClick={() => onChange(rows.filter((_, position) => position !== index))}>
                  <Trash2Icon className="size-4" aria-hidden />
                </Button>
              </div>
              {rowErrors.length > 0 ? <p className="text-xs text-destructive">{[...new Set(rowErrors)].join(' · ')}</p> : null}
            </li>
          );
        })}
      </ul>
      {listError ? <p className="text-xs text-destructive">{listError}</p> : null}
      <Button type="button" variant="outline" size="sm" className="min-h-11" data-testid="tpl-unit-add" onClick={() => onChange([...rows, { code: '', en: '', fr: '' }])}>
        <PlusIcon className="size-4" aria-hidden />
        {t.add}
      </Button>
    </div>
  );
}
