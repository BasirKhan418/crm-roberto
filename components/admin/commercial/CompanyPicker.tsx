'use client';

/**
 * M09/F3: company picker for company-specific modules / plans. Searches GET /api/admin/companies?search= (Super Admin)
 * and keeps the chosen ids; names are remembered from the searches (an id never seen shows its short id).
 */
import { useEffect, useState } from 'react';
import { Loader2, Plus, X } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { CommercialMessages } from '@/components/admin/commercial/messages';
import { InlineFieldError } from '@/components/admin/commercial/shared';

type CompanyOption = { _id: string; name: string; slug: string };

export function CompanyPicker({
  id,
  value,
  onChange,
  error,
  t,
}: {
  id: string;
  value: string[];
  onChange: (ids: string[]) => void;
  error?: string | null;
  t: CommercialMessages;
}) {
  const [search, setSearch] = useState('');
  const [results, setResults] = useState<CompanyOption[]>([]);
  const [names, setNames] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const term = search.trim();
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoading(true);
      try {
        const query = new URLSearchParams({ limit: '10' });
        if (term) query.set('search', term);
        const response = await fetch(`/api/admin/companies?${query.toString()}`, { cache: 'no-store', signal: controller.signal });
        const payload = (await response.json().catch(() => null)) as { data?: { items?: CompanyOption[] } } | null;
        const items = payload?.data?.items ?? [];
        setResults(items);
        setNames((current) => ({ ...current, ...Object.fromEntries(items.map((item) => [item._id, item.name || item.slug])) }));
      } catch {
        // aborted or offline: keep the previous results
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 250);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [search]);

  const chosen = new Set(value);

  return (
    <div className="space-y-2" data-testid={`${id}-picker`}>
      <Label htmlFor={`${id}-search`}>{t.companyPicker.label}</Label>
      {value.length > 0 ? (
        <ul className="flex flex-wrap gap-2" aria-label={t.companyPicker.label}>
          {value.map((companyId) => {
            const label = names[companyId] ?? companyId.slice(-6);
            return (
              <li key={companyId} className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 py-0.5 pr-1 pl-3 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">
                {label}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className="size-8 rounded-full"
                  aria-label={`${t.companyPicker.remove} ${label}`}
                  onClick={() => onChange(value.filter((entry) => entry !== companyId))}
                >
                  <X className="size-3.5" />
                </Button>
              </li>
            );
          })}
        </ul>
      ) : null}
      <Input
        id={`${id}-search`}
        type="search"
        value={search}
        placeholder={t.companyPicker.searchPlaceholder}
        aria-describedby={error ? `${id}-error` : undefined}
        aria-invalid={error ? true : undefined}
        onChange={(event) => setSearch(event.target.value)}
        className="h-10"
      />
      <InlineFieldError id={`${id}-error`} error={error} t={t} />
      <div role="status" aria-live="polite" className="sr-only">
        {loading ? t.common.loading : ''}
      </div>
      {loading ? (
        <Loader2 className="size-4 animate-spin text-muted-foreground" aria-hidden="true" />
      ) : results.length === 0 ? (
        <p className="text-xs text-muted-foreground">{t.companyPicker.noResults}</p>
      ) : (
        <ul className="max-h-48 space-y-1 overflow-y-auto" aria-label={t.companyPicker.search}>
          {results.map((company) => (
            <li key={company._id} className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-1.5 text-sm dark:border-slate-800">
              <span className="min-w-0 truncate">
                {company.name} <span className="text-xs text-muted-foreground">({company.slug})</span>
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-9 shrink-0"
                disabled={chosen.has(company._id)}
                aria-label={`${t.companyPicker.add} ${company.name}`}
                onClick={() => onChange([...value, company._id])}
              >
                <Plus className="size-4" />
                {t.companyPicker.add}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
