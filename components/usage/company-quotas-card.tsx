'use client';

import { useState } from 'react';
import { toast } from 'sonner';

import { useLocale } from '@/components/providers/locale-provider';
import { UsageMeters, type UsageOverview } from '@/components/usage/usage-meters';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { sendBusinessRequest } from '@/hooks/business-query';
import { useAdminCompanyQuotas } from '@/hooks/useCompanyUsage';
import { translate } from '@/lib/i18n/messages';
import { companyQuotasPatchSchema } from '@/validators/usage.schema';

type QuotaKey = keyof UsageOverview['quotas'];
type OptionKey = keyof UsageOverview['paidOptions'];

const QUOTA_FIELDS: Array<{ key: QuotaKey; label: string; step: string }> = [
  { key: 'storageGb', label: 'storageQuota', step: '0.01' },
  { key: 'voiceMinutesPerMonth', label: 'voiceQuota', step: '1' },
  { key: 'videoGbPerMonth', label: 'videoQuota', step: '0.01' },
  { key: 'transcriptionMinutesPerMonth', label: 'transcriptionQuota', step: '1' },
];
const OPTION_FIELDS: Array<{ key: OptionKey; label: string }> = [
  { key: 'voiceMessages', label: 'voice' },
  { key: 'videoMessages', label: 'video' },
  { key: 'aiTranscription', label: 'transcription' },
];

/** Accepts "12,5" and "12.5"; empty or invalid → NaN (the schema then reports the field). */
function parseNumber(value: string): number {
  const trimmed = value.trim().replace(',', '.');
  return trimmed === '' ? Number.NaN : Number(trimmed);
}

/**
 * M06/F5: Super Admin "Options & quotas" card on /admin/companies/[id]: paid chat options, the 4 quotas and the
 * current month's usage. Saves through PATCH /api/admin/companies/[id]/quotas, then tells the page to reload
 * (the feature-flag card above shows the same three flags).
 */
export function CompanyQuotasCard({ companyId, onSaved }: { companyId: string; onSaved?: () => void }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `usage.ui.${key}`, vars);
  const { overview, isLoading, error, mutate } = useAdminCompanyQuotas(companyId);

  if (isLoading && !overview) {
    return (
      <Card className="rounded-2xl">
        <CardContent className="p-5">
          <div role="status" aria-label={t('loading')} className="space-y-3">
            <Skeleton className="h-5 w-1/3" />
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-full" />
          </div>
        </CardContent>
      </Card>
    );
  }
  if (error || !overview) {
    return (
      <Card className="rounded-2xl">
        <CardContent className="flex flex-wrap items-center gap-3 p-5 text-sm" role="alert">
          <span>{t('loadFailed')}</span>
          <Button type="button" variant="outline" size="sm" onClick={() => void mutate()}>
            {t('retry')}
          </Button>
        </CardContent>
      </Card>
    );
  }
  return <QuotasForm key={JSON.stringify([overview.quotas, overview.paidOptions])} overview={overview} t={t} onSaved={async () => { await mutate(); onSaved?.(); }} companyId={companyId} />;
}

function QuotasForm({
  overview,
  companyId,
  t,
  onSaved,
}: {
  overview: UsageOverview;
  companyId: string;
  t: (key: string, vars?: Record<string, string | number>) => string;
  onSaved: () => Promise<void>;
}) {
  const [quotas, setQuotas] = useState<Record<QuotaKey, string>>(() => Object.fromEntries(QUOTA_FIELDS.map((field) => [field.key, String(overview.quotas[field.key])])) as Record<QuotaKey, string>);
  const [options, setOptions] = useState<UsageOverview['paidOptions']>(overview.paidOptions);
  const [errors, setErrors] = useState<Partial<Record<QuotaKey, string>>>({});
  const [saving, setSaving] = useState(false);

  async function save() {
    const candidate = Object.fromEntries(QUOTA_FIELDS.map((field) => [field.key, parseNumber(quotas[field.key])]));
    const parsed = companyQuotasPatchSchema.safeParse(candidate);
    if (!parsed.success) {
      const next: Partial<Record<QuotaKey, string>> = {};
      for (const issue of parsed.error.issues) next[issue.path[0] as QuotaKey] = t('invalidNumber');
      setErrors(next);
      return;
    }
    setErrors({});
    setSaving(true);
    const result = await sendBusinessRequest(`/api/admin/companies/${companyId}/quotas`, 'PATCH', { quotas: parsed.data, featureFlags: options });
    setSaving(false);
    if (!result.ok) {
      toast.error(t('saveFailed'));
      return;
    }
    toast.success(t('saved'));
    await onSaved();
  }

  return (
    <Card className="rounded-2xl border-slate-200/80 bg-white shadow-sm dark:border-slate-800/70 dark:bg-slate-950/40" data-testid="admin-quota-card">
      <CardHeader>
        <CardTitle className="font-heading text-xl">{t('adminTitle')}</CardTitle>
        <CardDescription>{t('adminDescription')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <fieldset className="space-y-2">
          <legend className="text-sm font-semibold">{t('optionsTitle')}</legend>
          {OPTION_FIELDS.map((field) => {
            const id = `admin-option-${field.key}`;
            return (
              <div key={field.key} className="flex items-center justify-between gap-3 rounded-xl border border-slate-200/80 px-3 py-2 dark:border-slate-800/70">
                <Label htmlFor={id} className="text-sm font-medium">
                  {t(field.label)}
                </Label>
                <div className="flex items-center gap-2">
                  <span className="text-xs text-muted-foreground">{options[field.key] ? t('optionOn') : t('optionOff')}</span>
                  <Switch id={id} data-testid={`admin-option-${field.key}`} checked={options[field.key]} onCheckedChange={(checked) => setOptions((current) => ({ ...current, [field.key]: checked }))} />
                </div>
              </div>
            );
          })}
        </fieldset>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {QUOTA_FIELDS.map((field) => {
            const id = `admin-quota-${field.key}`;
            const errorId = `${id}-error`;
            return (
              <div key={field.key} className="space-y-1.5">
                <Label htmlFor={id}>{t(field.label)}</Label>
                <Input
                  id={id}
                  data-testid={id}
                  inputMode="decimal"
                  value={quotas[field.key]}
                  aria-invalid={Boolean(errors[field.key])}
                  aria-describedby={errors[field.key] ? errorId : undefined}
                  onChange={(event) => setQuotas((current) => ({ ...current, [field.key]: event.target.value }))}
                />
                {errors[field.key] ? (
                  <p id={errorId} className="text-xs text-red-700 dark:text-red-400">
                    {errors[field.key]}
                  </p>
                ) : null}
              </div>
            );
          })}
        </div>
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">{t('period', { period: overview.period })}</p>
          <UsageMeters overview={overview} idPrefix="admin-usage" />
        </div>
        <Button type="button" data-testid="admin-quota-save" disabled={saving} onClick={() => void save()}>
          {saving ? t('saving') : t('save')}
        </Button>
      </CardContent>
    </Card>
  );
}
