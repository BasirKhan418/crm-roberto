'use client';

import { type FormEvent, useState } from 'react';

import { toast } from 'sonner';

import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { translate } from '@/lib/i18n/messages';
import { costRateSchema } from '@/validators/profitability.schema';

/** Typed value → the API value: "" = null (clears the rate), "45,5" = 45.5; NaN when it is not a number. */
export function parseCostRateInput(raw: string): number | null {
  const text = raw.trim().replace(',', '.');
  if (text === '') return null;
  return /^\d+(\.\d+)?$/.test(text) ? Number(text) : Number.NaN;
}

function formatRate(value: number | null | undefined, locale: 'en' | 'fr') {
  if (value === null || value === undefined) return '';
  return locale === 'fr' ? String(value).replace('.', ',') : String(value);
}

/**
 * M03/F6: Settings → Users "Hourly cost" cell (settings:manage + projectFinancials:view). PATCH
 * /api/settings/users/[id]/cost-rate, validated with the API's own Zod schema.
 */
export function UserCostRateCell({ userId, name, value, onSaved }: { userId: string; name: string; value: number | null | undefined; onSaved: (rate: number | null) => void }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `profitability.ui.${key}`, vars);
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const current = draft ?? formatRate(value, locale);
  const changed = draft !== null && draft !== formatRate(value, locale);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!changed) return;
    const parsed = costRateSchema.safeParse({ hourlyCostRate: parseCostRateInput(current) });
    if (!parsed.success) {
      toast.error(translate(locale, 'profitability.validation.invalidCostRate'));
      return;
    }
    setSaving(true);
    const result = await sendBusinessRequest<{ item: { hourlyCostRate: number | null } }>(`/api/settings/users/${userId}/cost-rate`, 'PATCH', parsed.data);
    setSaving(false);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    setDraft(null);
    onSaved(result.data.item.hourlyCostRate);
    toast.success(t('costRateSaved'));
  }

  return (
    <form className="flex items-center gap-1" onSubmit={(event) => void submit(event)}>
      <Input
        inputMode="decimal"
        autoComplete="off"
        className="h-8 w-24"
        value={current}
        placeholder="–"
        aria-label={t('costRateLabel', { name })}
        title={t('costRateHint')}
        disabled={saving}
        onChange={(event) => setDraft(event.target.value)}
        data-testid={`user-cost-rate-${userId}`}
      />
      {changed ? (
        <Button type="submit" size="sm" disabled={saving} data-testid={`user-cost-rate-save-${userId}`}>
          {t('costRateSave')}
        </Button>
      ) : null}
    </form>
  );
}
