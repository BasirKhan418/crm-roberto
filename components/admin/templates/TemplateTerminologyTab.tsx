'use client';

import { PlusIcon, Trash2Icon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { Locale } from '@/components/providers/locale-provider';
import { EDITOR_TERM_KEYS, fillPlaceholders, rowsToTerminology, type TermRow } from '@/lib/templates/template-editor';
import { resolveTerm } from '@/lib/terminology';

import { templateAdminMessages } from './template-admin-text';

const PREVIEW_TERMS = ['project', 'task', 'client', 'workItem'] as const;

/** M09/F5 "Terminology" tab: term key → EN / FR labels, with a live preview of the sidebar labels. */
export function TemplateTerminologyTab({
  rows,
  locale,
  errors,
  onChange,
}: {
  rows: TermRow[];
  locale: Locale;
  errors: Record<string, string>;
  onChange: (rows: TermRow[]) => void;
}) {
  const t = templateAdminMessages[locale].terminology;
  const map = rowsToTerminology(rows);
  const update = (index: number, patch: Partial<TermRow>) => onChange(rows.map((row, position) => (position === index ? { ...row, ...patch } : row)));
  const termErrors = Object.entries(errors).filter(([path]) => path === 'terminology' || path.startsWith('terminology.'));

  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">{t.description}</p>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_260px]">
        <div className="space-y-2">
          <div className="hidden grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_2.75rem] gap-2 px-1 text-xs font-medium text-muted-foreground sm:grid" aria-hidden>
            <span>{t.key}</span>
            <span>{t.labelEn}</span>
            <span>{t.labelFr}</span>
            <span />
          </div>
          <ul className="space-y-2" data-testid="tpl-terms">
            {rows.map((row, index) => {
              const fixed = EDITOR_TERM_KEYS.includes(row.key) && index < EDITOR_TERM_KEYS.length;
              return (
                <li key={index} className="grid gap-2 rounded-md border border-border/50 p-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_2.75rem] sm:border-0 sm:p-0" data-testid={`tpl-term-${row.key || index}`}>
                  <Input
                    aria-label={`${t.key} ${index + 1}`}
                    className="font-mono"
                    value={row.key}
                    readOnly={fixed}
                    maxLength={40}
                    onChange={(event) => update(index, { key: event.target.value })}
                  />
                  <Input aria-label={`${t.labelEn}: ${row.key || index + 1}`} data-testid={`tpl-term-${row.key || index}-en`} value={row.en} maxLength={60} onChange={(event) => update(index, { en: event.target.value })} />
                  <Input aria-label={`${t.labelFr}: ${row.key || index + 1}`} data-testid={`tpl-term-${row.key || index}-fr`} value={row.fr} maxLength={60} onChange={(event) => update(index, { fr: event.target.value })} />
                  {fixed ? (
                    <span />
                  ) : (
                    <Button type="button" variant="ghost" size="icon" className="size-11" aria-label={fillPlaceholders(t.remove, { key: row.key || String(index + 1) })} onClick={() => onChange(rows.filter((_, position) => position !== index))}>
                      <Trash2Icon className="size-4" aria-hidden />
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
          {termErrors.length > 0 ? (
            <ul className="space-y-0.5">
              {termErrors.map(([path, message]) => (
                <li key={path} className="text-xs text-destructive">
                  {path.replace(/^terminology\.?/, '') || 'terminology'}: {message}
                </li>
              ))}
            </ul>
          ) : null}
          <Button type="button" variant="outline" size="sm" className="min-h-11" data-testid="tpl-term-add" onClick={() => onChange([...rows, { key: '', en: '', fr: '' }])}>
            <PlusIcon className="size-4" aria-hidden />
            {t.add}
          </Button>
        </div>

        <aside className="space-y-3 rounded-lg border border-dashed border-border/80 bg-muted/20 p-3" aria-labelledby="tpl-term-preview-title" data-testid="tpl-term-preview">
          <h3 id="tpl-term-preview-title" className="text-sm font-medium">
            {t.preview}
          </h3>
          {(['en', 'fr'] as const).map((language) => (
            <div key={language} className="space-y-1">
              <p className="text-xs text-muted-foreground">{language === 'en' ? t.previewEn : t.previewFr}</p>
              <ul className="space-y-1 text-sm" lang={language}>
                {PREVIEW_TERMS.map((term) => (
                  <li key={term} className="rounded-md bg-background px-2 py-1" data-testid={`tpl-term-preview-${language}-${term}`}>
                    {resolveTerm(map, term, language, 'other')}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </aside>
      </div>
    </div>
  );
}
