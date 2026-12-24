'use client';

import { useMemo, useState } from 'react';
import useSWR from 'swr';

import { Loader2Icon, MinusIcon, PackageMinusIcon, PackagePlusIcon, PlusIcon, SearchIcon, Trash2Icon } from 'lucide-react';
import { toast } from 'sonner';

import { unitText } from '@/lib/units/display';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { apiFieldErrors, apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { translate } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';

export type LoadingSlipDirection = 'out' | 'return';
type MaterialHit = { _id: string; name: string; unit: string; sku: string | null; available: number; packaging?: { label?: string | null; contentQty?: number | null } | null };
type OnSiteRow = { materialId: string; name: string; unit: string; quantity: number };
type Line = { materialId: string; name: string; unit: string; quantity: string; unitInput: 'base' | 'pack'; packLabel: string | null; packContent: number | null; max: number | null };

async function getJson<R>(url: string): Promise<R> {
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return (await response.json()) as R;
}

const qtyText = (value: number, locale: string) => new Intl.NumberFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { maximumFractionDigits: 3 }).format(value);

/**
 * Client spec 21 Dec 2026 §3.5 — « Bon de chargement » (mobile first): the site lead picks the products and quantities
 * that leave the depot for the project (stock out), or that come back (« Retour au dépôt », stock in — only what was
 * taken to this project). Big touch targets; packs (palettes, rolls…) when the material has a pack content.
 */
export function LoadingSlipDialog({
  projectId,
  projectLabel,
  open,
  onOpenChange,
  onSaved,
  initialDirection = 'out',
  onSite = [],
}: {
  projectId: string;
  projectLabel: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved?: () => void;
  initialDirection?: LoadingSlipDirection;
  onSite?: OnSiteRow[];
}) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `loadingSlips.ui.${key}`, vars);
  const [direction, setDirection] = useState<LoadingSlipDirection>(initialDirection);
  const [lines, setLines] = useState<Line[]>([]);
  const [note, setNote] = useState('');
  const [search, setSearch] = useState('');
  const debounced = useDebouncedValue(search, 250);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const { data, isLoading } = useSWR<{ items: MaterialHit[] }>(
    open && direction === 'out' ? `/api/materials?isActive=true&limit=20&search=${encodeURIComponent(debounced.trim())}` : null,
    getJson,
    { keepPreviousData: true }
  );
  const picked = useMemo(() => new Set(lines.map((line) => line.materialId)), [lines]);
  const returnable = onSite.filter((row) => !picked.has(row.materialId) && (!debounced.trim() || row.name.toLowerCase().includes(debounced.trim().toLowerCase())));

  function switchDirection(next: LoadingSlipDirection) {
    if (next === direction) return;
    setDirection(next);
    setLines([]);
    setErrors({});
  }

  function add(hit: { materialId: string; name: string; unit: string; packLabel?: string | null; packContent?: number | null; max?: number | null }) {
    setLines((current) => [
      ...current,
      { materialId: hit.materialId, name: hit.name, unit: hit.unit, quantity: '', unitInput: 'base', packLabel: hit.packLabel ?? null, packContent: hit.packContent ?? null, max: hit.max ?? null },
    ]);
    setSearch('');
  }

  function update(index: number, patch: Partial<Line>) {
    setLines((current) => current.map((line, at) => (at === index ? { ...line, ...patch } : line)));
  }

  function step(index: number, delta: number) {
    const value = Number((lines[index].quantity || '0').replace(',', '.')) || 0;
    update(index, { quantity: String(Math.max(0, value + delta)) });
  }

  async function save() {
    const payload = lines.map((line) => ({ materialId: line.materialId, quantity: Number(line.quantity.replace(',', '.')), unitInput: line.unitInput }));
    const invalid = payload.findIndex((line) => !(line.quantity > 0));
    if (lines.length === 0) {
      setErrors({ general: t('noLines') });
      return;
    }
    if (invalid >= 0) {
      setErrors({ [`lines.${invalid}.quantity`]: t('invalidQuantity') });
      return;
    }
    setBusy(true);
    const result = await sendBusinessRequest(`/api/projects/${projectId}/loading-slips`, 'POST', { direction, lines: payload, note: note.trim() || null });
    setBusy(false);
    if (!result.ok) {
      const fieldErrors = apiFieldErrors(locale, result.errors);
      setErrors({ ...fieldErrors, general: apiMessageText(locale, result.message) });
      return;
    }
    toast.success(direction === 'out' ? t('savedOut') : t('savedReturn'));
    onSaved?.();
    onOpenChange(false);
  }

  const lineError = (index: number) => errors[`lines.${index}.quantity`] || errors[`lines.${index}.materialId`] || errors[`lines.${index}.unitInput`];
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-1rem)] overflow-y-auto sm:max-w-xl" data-testid="loading-slip-dialog">
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
          <DialogDescription>{projectLabel}</DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label={t('direction')}>
          {(['out', 'return'] as const).map((value) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={direction === value}
              onClick={() => switchDirection(value)}
              className={cn('flex min-h-14 items-center justify-center gap-2 rounded-xl border px-3 text-sm font-medium', direction === value ? 'border-primary bg-primary/10 text-primary' : 'bg-card hover:bg-muted/50')}
              data-testid={`loading-slip-direction-${value}`}
            >
              {value === 'out' ? <PackageMinusIcon className="size-5" aria-hidden /> : <PackagePlusIcon className="size-5" aria-hidden />}
              {t(value === 'out' ? 'directionOut' : 'directionReturn')}
            </button>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">{t(direction === 'out' ? 'hintOut' : 'hintReturn')}</p>

        {lines.length > 0 ? (
          <ul className="space-y-2" data-testid="loading-slip-lines">
            {lines.map((line, index) => (
              <li key={line.materialId} className="space-y-2 rounded-xl border bg-card p-3">
                <div className="flex items-start justify-between gap-2">
                  <p className="min-w-0 text-sm font-medium">{line.name}</p>
                  <Button type="button" variant="ghost" size="icon" className="size-9 shrink-0" aria-label={t('removeLine', { name: line.name })} onClick={() => setLines((current) => current.filter((_, at) => at !== index))}>
                    <Trash2Icon className="size-4" aria-hidden />
                  </Button>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button type="button" variant="outline" size="icon" className="size-11" aria-label={t('less')} onClick={() => step(index, -1)}>
                    <MinusIcon className="size-4" aria-hidden />
                  </Button>
                  <Input
                    inputMode="decimal"
                    className="h-11 w-24 text-center text-base"
                    value={line.quantity}
                    aria-label={t('quantityOf', { name: line.name })}
                    aria-invalid={Boolean(lineError(index)) || undefined}
                    onChange={(event) => update(index, { quantity: event.target.value })}
                    data-testid={`loading-slip-qty-${index}`}
                  />
                  <Button type="button" variant="outline" size="icon" className="size-11" aria-label={t('more')} onClick={() => step(index, 1)}>
                    <PlusIcon className="size-4" aria-hidden />
                  </Button>
                  {line.packContent && direction === 'out' ? (
                    <select
                      className="h-11 rounded-md border bg-background px-2 text-sm"
                      value={line.unitInput}
                      aria-label={t('unitInput')}
                      onChange={(event) => update(index, { unitInput: event.target.value === 'pack' ? 'pack' : 'base' })}
                    >
                      <option value="base">{line.unit}</option>
                      <option value="pack">{t('packOf', { label: line.packLabel || t('pack'), content: qtyText(line.packContent, locale), unit: line.unit })}</option>
                    </select>
                  ) : (
                    <span className="text-sm text-muted-foreground">{unitText(line.unit)}</span>
                  )}
                  {line.max !== null ? <span className="text-xs text-muted-foreground">{t(direction === 'out' ? 'availableAtDepot' : 'onSite', { quantity: qtyText(line.max, locale), unit: line.unit })}</span> : null}
                </div>
                {lineError(index) ? <p className="text-sm text-rose-700">{lineError(index)}</p> : null}
              </li>
            ))}
          </ul>
        ) : null}

        <div className="space-y-2">
          <Label htmlFor="loading-slip-search">{t(direction === 'out' ? 'addProduct' : 'addReturn')}</Label>
          <div className="relative">
            <SearchIcon className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input id="loading-slip-search" className="h-11 pl-9" value={search} placeholder={t('searchPlaceholder')} onChange={(event) => setSearch(event.target.value)} data-testid="loading-slip-search" />
          </div>
          <ul className="max-h-64 divide-y overflow-y-auto rounded-xl border" data-testid="loading-slip-results">
            {direction === 'out' ? (
              isLoading && !data ? (
                <li className="p-3 text-sm text-muted-foreground">{t('loading')}</li>
              ) : (data?.items ?? []).filter((hit) => !picked.has(hit._id)).length === 0 ? (
                <li className="p-3 text-sm text-muted-foreground">{t('noResults')}</li>
              ) : (
                (data?.items ?? [])
                  .filter((hit) => !picked.has(hit._id))
                  .map((hit) => (
                    <li key={hit._id}>
                      <button
                        type="button"
                        className="flex min-h-12 w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-muted/50"
                        onClick={() => add({ materialId: hit._id, name: hit.name, unit: hit.unit, packLabel: hit.packaging?.label ?? null, packContent: hit.packaging?.contentQty ?? null, max: hit.available })}
                      >
                        <span className="min-w-0 truncate font-medium">{hit.name}</span>
                        <span className={cn('shrink-0 text-xs', hit.available > 0 ? 'text-muted-foreground' : 'text-rose-700')}>{t('availableAtDepot', { quantity: qtyText(hit.available, locale), unit: hit.unit })}</span>
                      </button>
                    </li>
                  ))
              )
            ) : returnable.length === 0 ? (
              <li className="p-3 text-sm text-muted-foreground">{onSite.length === 0 ? t('nothingOnSite') : t('noResults')}</li>
            ) : (
              returnable.map((row) => (
                <li key={row.materialId}>
                  <button
                    type="button"
                    className="flex min-h-12 w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-muted/50"
                    onClick={() => add({ materialId: row.materialId, name: row.name, unit: row.unit, max: row.quantity })}
                  >
                    <span className="min-w-0 truncate font-medium">{row.name}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">{t('onSite', { quantity: qtyText(row.quantity, locale), unit: row.unit })}</span>
                  </button>
                </li>
              ))
            )}
          </ul>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="loading-slip-note">{t('note')}</Label>
          <Textarea id="loading-slip-note" rows={2} maxLength={2000} value={note} onChange={(event) => setNote(event.target.value)} placeholder={t('notePlaceholder')} />
        </div>
        {errors.general ? (
          <p className="text-sm text-rose-700" role="alert">
            {errors.general}
          </p>
        ) : null}
        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" className="min-h-11" onClick={() => onOpenChange(false)} disabled={busy}>
            {t('cancel')}
          </Button>
          <Button type="button" className="min-h-11" onClick={() => void save()} disabled={busy || lines.length === 0} data-testid="loading-slip-save">
            {busy ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
            {t(direction === 'out' ? 'saveOut' : 'saveReturn', { count: lines.length })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
