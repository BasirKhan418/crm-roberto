'use client';

import { useState } from 'react';
import { toast } from 'sonner';

import { claimText } from '@/components/garage/claims/claim-ui';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Skeleton } from '@/components/ui/skeleton';
import { apiMessageText } from '@/hooks/business-query';
import { saveClaimSettings, useClaimSettings } from '@/hooks/useClaims';
import { CLAIM_VAT_TREATMENTS, type ClaimVatTreatment } from '@/lib/garage/claims';

/** Settings → Workshop (garages, §9 / §15): default VAT treatment of the insurer share on new claims. */
export function ClaimSettingsCard({ canManage }: { canManage: boolean }) {
  const { locale } = useLocale();
  const t = claimText(locale);
  const { settings, mutate } = useClaimSettings();
  const [value, setValue] = useState<ClaimVatTreatment | null>(null);
  const [saving, setSaving] = useState(false);
  const current = value ?? settings?.vatTreatment ?? null;

  async function save() {
    if (!value) return;
    setSaving(true);
    const result = await saveClaimSettings({ vatTreatment: value });
    setSaving(false);
    if (!result.ok) return void toast.error(apiMessageText(locale, result.errors?.[0]?.message ?? result.message));
    toast.success(t('settings.saved'));
    setValue(null);
    void mutate({ success: true, settings: result.data.settings }, { revalidate: false });
  }

  return (
    <section className="space-y-3 rounded-2xl border p-4" data-testid="claim-settings">
      <div className="space-y-1">
        <h3 className="font-semibold">{t('settings.title')}</h3>
        <p className="text-sm text-muted-foreground">{t('settings.description')}</p>
      </div>
      {!current ? (
        <Skeleton className="h-16 w-full" />
      ) : (
        <RadioGroup value={current} onValueChange={(next) => setValue(next as ClaimVatTreatment)} disabled={!canManage} aria-label={t('fields.vatTreatment')}>
          {CLAIM_VAT_TREATMENTS.map((option) => (
            <div key={option} className="flex items-center gap-2">
              <RadioGroupItem id={`claim-vat-${option}`} value={option} />
              <Label htmlFor={`claim-vat-${option}`} className="font-normal">
                {t(`vatTreatments.${option}`)}
              </Label>
            </div>
          ))}
        </RadioGroup>
      )}
      <p className="text-xs text-muted-foreground">{t('vatHint')}</p>
      {canManage && value && value !== settings?.vatTreatment ? (
        <Button type="button" size="sm" disabled={saving} onClick={() => void save()} data-testid="claim-settings-save">
          {t('actions.save')}
        </Button>
      ) : null}
    </section>
  );
}
