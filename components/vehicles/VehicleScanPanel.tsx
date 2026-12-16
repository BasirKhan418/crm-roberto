'use client';

import { CameraIcon, Loader2Icon, ScanLineIcon, XIcon } from 'lucide-react';
import { useRef, useState } from 'react';

import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { apiMessageText } from '@/hooks/business-query';
import type { IdentifiedValue, IdentifyField, IdentifyResult } from '@/lib/garage/identify';
import { translate } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';

/** Form keys the scan can fill (engineCc goes to the free "engine" field as "1598 cm³"). */
export type ScanTarget = 'plate' | 'vin' | 'make' | 'model' | 'version' | 'firstRegistration' | 'manufactureYear' | 'engine' | 'powerKw' | 'fuel' | 'colour';
const TARGET: Record<IdentifyField, ScanTarget> = {
  plate: 'plate',
  vin: 'vin',
  make: 'make',
  model: 'model',
  version: 'version',
  firstRegistration: 'firstRegistration',
  manufactureYear: 'manufactureYear',
  engineCc: 'engine',
  powerKw: 'powerKw',
  fuel: 'fuel',
  colour: 'colour',
};
const ORDER: IdentifyField[] = ['plate', 'vin', 'make', 'model', 'version', 'firstRegistration', 'manufactureYear', 'engineCc', 'powerKw', 'fuel', 'colour'];

type Row = { field: IdentifyField; value: string; source: IdentifiedValue['source']; confidence: IdentifiedValue['confidence']; apply: boolean };

/**
 * Garage sector (§4, §19): "Scan the registration certificate" in the vehicle form. A photo or PDF is read on the
 * server (never stored); the fields found are listed with their source and confidence, editable, each ticked to be
 * applied (a field already filled in the form is not ticked by default). Applying fills the form only: the user still
 * reviews and saves, and the form's duplicate check then points to an existing vehicle.
 */
export function VehicleScanPanel({ current, onApply }: { current: Partial<Record<ScanTarget, string>>; onApply: (values: Partial<Record<ScanTarget, string>>) => void }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `garage.identify.${key}`, vars);
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [aiUsed, setAiUsed] = useState(false);

  const scan = async (file: File) => {
    setBusy(true);
    setNotice(null);
    setRows(null);
    try {
      const body = new FormData();
      body.append('file', file);
      const response = await fetch('/api/vehicles/identify', { method: 'POST', body });
      const json = (await response.json().catch(() => ({}))) as { item?: { fields: IdentifyResult; textFound: boolean; aiUsed: boolean }; message?: string };
      if (!response.ok || !json.item) {
        setNotice(apiMessageText(locale, json.message ?? null, 'garage.identify.errors.unreadable'));
        return;
      }
      const found = ORDER.flatMap((field) => {
        const value = json.item!.fields[field];
        if (!value) return [];
        const target = TARGET[field];
        const shown = field === 'engineCc' ? `${value.value} cm³` : value.value;
        const existing = (current[target] ?? '').trim();
        return [{ field, value: shown, source: value.source, confidence: value.confidence, apply: existing === '' || existing.toUpperCase() === shown.toUpperCase() }];
      });
      setAiUsed(json.item.aiUsed);
      if (!found.length) setNotice(t(json.item.textFound ? 'nothingFound' : 'noText'));
      else setRows(found);
    } catch {
      setNotice(t('errors.unreadable'));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };

  const apply = () => {
    if (!rows) return;
    const values: Partial<Record<ScanTarget, string>> = {};
    for (const row of rows) if (row.apply && row.value.trim()) values[TARGET[row.field]] = row.value.trim();
    onApply(values);
    setRows(null);
  };

  return (
    <div className="space-y-2 rounded-xl border border-dashed p-3" data-testid="vehicle-scan">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-sm font-medium">
            <ScanLineIcon className="size-4" aria-hidden />
            {t('title')}
          </p>
          <p className="text-xs text-muted-foreground">{t('hint')}</p>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={() => input.current?.click()} disabled={busy} data-testid="vehicle-scan-button">
          {busy ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <CameraIcon className="size-4" aria-hidden />}
          {busy ? t('reading') : t('scan')}
        </Button>
        <input
          ref={input}
          type="file"
          accept="image/jpeg,image/png,image/webp,image/heic,application/pdf"
          className="sr-only"
          tabIndex={-1}
          aria-hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void scan(file);
          }}
        />
      </div>
      {notice ? (
        <p className="text-sm text-muted-foreground" role="status">
          {notice}
        </p>
      ) : null}
      {rows ? (
        <div className="space-y-2" data-testid="vehicle-scan-review">
          <p className="text-xs text-muted-foreground">{t(aiUsed ? 'reviewAi' : 'review')}</p>
          <ul className="space-y-1.5">
            {rows.map((row, index) => (
              <li key={row.field} className="grid grid-cols-[auto_8rem_1fr] items-center gap-2 sm:grid-cols-[auto_10rem_1fr_auto]">
                <Checkbox
                  checked={row.apply}
                  aria-label={t(`fields.${row.field}`)}
                  onCheckedChange={(value) => setRows((current) => current!.map((item, position) => (position === index ? { ...item, apply: value === true } : item)))}
                />
                <span className="truncate text-sm">{t(`fields.${row.field}`)}</span>
                <Input
                  value={row.value}
                  onChange={(event) => setRows((current) => current!.map((item, position) => (position === index ? { ...item, value: event.target.value } : item)))}
                  className={cn('h-8', row.field === 'plate' || row.field === 'vin' ? 'font-mono uppercase' : '')}
                  aria-label={t(`fields.${row.field}`)}
                />
                <span className={cn('hidden text-xs sm:inline', row.confidence === 'low' ? 'text-amber-700 dark:text-amber-400' : 'text-muted-foreground')}>
                  {t(`sources.${row.source}`)}
                  {row.confidence === 'low' ? ` · ${t('check')}` : ''}
                </span>
              </li>
            ))}
          </ul>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => setRows(null)}>
              <XIcon className="size-4" aria-hidden />
              {t('discard')}
            </Button>
            <Button type="button" size="sm" onClick={apply} data-testid="vehicle-scan-apply">
              {t('apply')}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
