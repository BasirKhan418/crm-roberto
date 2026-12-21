'use client';

import { useState } from 'react';

import { toast } from 'sonner';

import { useLocale } from '@/components/providers/locale-provider';
import { Switch } from '@/components/ui/switch';
import { apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { translate } from '@/lib/i18n/messages';

/**
 * Client spec 21 Dec 2026 §3.4: Settings › Users « Voir les prix ». On = the role decides (null); off = this user never
 * sees project prices (the extra-work report hides its price columns, the office prices it). PATCH …/price-visibility.
 */
export function UserPriceVisibilityCell({ userId, name, value, onSaved }: { userId: string; name: string; value: boolean | null | undefined; onSaved: (value: boolean | null) => void }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `profitability.ui.${key}`, vars);
  const [saving, setSaving] = useState(false);
  const checked = value !== false;

  async function change(next: boolean) {
    setSaving(true);
    const canSeePrices = next ? null : false;
    const result = await sendBusinessRequest<{ item: { canSeePrices: boolean | null } }>(`/api/settings/users/${userId}/price-visibility`, 'PATCH', { canSeePrices });
    setSaving(false);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    onSaved(result.data.item.canSeePrices);
    toast.success(next ? t('pricesShown', { name }) : t('pricesHidden', { name }));
  }

  return (
    <label className="inline-flex min-h-11 items-center gap-2 text-sm">
      <Switch checked={checked} disabled={saving} onCheckedChange={(next) => void change(next)} aria-label={t('canSeePricesFor', { name })} data-testid={`user-can-see-prices-${userId}`} />
      <span className="text-muted-foreground">{checked ? t('pricesOn') : t('pricesOff')}</span>
    </label>
  );
}
