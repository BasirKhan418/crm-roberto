'use client';

/**
 * Super Admin → Trial & registration (/admin/trial-settings): public registration mode, Super Admin notifications and
 * the one universal free trial (duration, modules, users, storage, usage limits, restrictions, reminders, retention).
 * API: GET / PATCH /api/admin/platform-settings.
 */
import { useEffect, useMemo, useState } from 'react';
import { RefreshCw, Save } from 'lucide-react';
import { toast } from 'sonner';

import { platformMessages } from '@/components/admin/platform/messages';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { AdminRequestError, sendAdminJson, useAdminModules } from '@/hooks/useAdminCommercial';
import { usePlatformSettings, type PlatformSettingsView } from '@/hooks/useAdminPlatform';
import { resolveTranslatedText } from '@/lib/i18n/messages';
import { MODULE_CATALOGUE } from '@/lib/modules/catalogue';
import { REGISTRATION_MODES, TRIAL_QUOTA_METRICS, type RegistrationMode, type TrialQuotaMetric } from '@/lib/trial/config';

type FormState = {
  mode: RegistrationMode;
  notifySuperAdmins: boolean;
  notificationEmails: string;
  durationDays: string;
  maxUsers: string;
  storageGb: string;
  moduleKeys: string[];
  quotas: Record<TrialQuotaMetric, string>;
  blockOnlinePayments: boolean;
  blockSms: boolean;
  reminderDaysBefore: string;
  retentionDays: string;
  deleteAfterRetention: boolean;
};

function toForm(settings: PlatformSettingsView): FormState {
  return {
    mode: settings.registration.mode,
    notifySuperAdmins: settings.registration.notifySuperAdmins,
    notificationEmails: settings.registration.notificationEmails.join(', '),
    durationDays: String(settings.trial.durationDays),
    maxUsers: String(settings.trial.maxUsers),
    storageGb: String(settings.trial.storageGb),
    moduleKeys: [...settings.trial.moduleKeys],
    quotas: Object.fromEntries(TRIAL_QUOTA_METRICS.map((metric) => [metric, settings.trial.quotas[metric] === null ? '' : String(settings.trial.quotas[metric])])) as Record<TrialQuotaMetric, string>,
    blockOnlinePayments: settings.trial.blockOnlinePayments,
    blockSms: settings.trial.blockSms,
    reminderDaysBefore: settings.trial.reminderDaysBefore.join(', '),
    retentionDays: String(settings.trial.retentionDays),
    deleteAfterRetention: settings.trial.deleteAfterRetention,
  };
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function wholeNumber(value: string, min: number, max: number): number | null {
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number.parseInt(trimmed, 10);
  return parsed >= min && parsed <= max ? parsed : null;
}

export default function AdminTrialSettingsPage() {
  const { locale } = useLocale();
  const t = platformMessages[locale];
  const { settings, isLoading, error, mutate } = usePlatformSettings();
  const { modules } = useAdminModules();
  const [form, setForm] = useState<FormState | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (settings) setForm(toForm(settings));
  }, [settings]);

  // Sellable modules only: core modules are always on and cannot be switched off for the trial.
  const sellable = useMemo(() => {
    const source = modules.length > 0 ? modules : MODULE_CATALOGUE.map((row) => ({ ...row, isActive: true }));
    return source.filter((row) => row.category !== 'core' && row.isActive !== false).map((row) => ({ key: row.key, name: row.name[locale] || row.name.en || row.key }));
  }, [modules, locale]);

  function update<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((current) => (current ? { ...current, [key]: value } : current));
  }

  function buildPayload(state: FormState): { payload: Record<string, unknown> | null; fieldErrors: Record<string, string> } {
    const fieldErrors: Record<string, string> = {};
    const durationDays = wholeNumber(state.durationDays, 1, 365);
    if (durationDays === null) fieldErrors.durationDays = t.trialSettings.invalidNumber;
    const maxUsers = wholeNumber(state.maxUsers, 1, 10_000);
    if (maxUsers === null) fieldErrors.maxUsers = t.trialSettings.invalidNumber;
    const storageGb = Number(state.storageGb.replace(',', '.'));
    if (!state.storageGb.trim() || !Number.isFinite(storageGb) || storageGb < 0 || storageGb > 10_000) fieldErrors.storageGb = t.trialSettings.invalidNumber;
    const retentionDays = wholeNumber(state.retentionDays, 1, 3650);
    if (retentionDays === null) fieldErrors.retentionDays = t.trialSettings.invalidNumber;

    const quotas = {} as Record<TrialQuotaMetric, number | null>;
    for (const metric of TRIAL_QUOTA_METRICS) {
      const raw = state.quotas[metric].trim();
      if (!raw) {
        quotas[metric] = null;
        continue;
      }
      const value = wholeNumber(raw, 0, 1_000_000);
      if (value === null) fieldErrors[`quota.${metric}`] = t.trialSettings.invalidNumber;
      else quotas[metric] = value;
    }

    const reminderParts = state.reminderDaysBefore.split(',').map((part) => part.trim()).filter(Boolean);
    const reminderDaysBefore = reminderParts.map((part) => wholeNumber(part, 1, 60));
    if (reminderDaysBefore.some((value) => value === null) || reminderDaysBefore.length > 6) fieldErrors.reminderDaysBefore = t.trialSettings.invalidNumber;

    const notificationEmails = state.notificationEmails.split(',').map((part) => part.trim().toLowerCase()).filter(Boolean);
    if (notificationEmails.some((email) => !EMAIL_PATTERN.test(email)) || notificationEmails.length > 10) fieldErrors.notificationEmails = t.trialSettings.invalidEmails;

    if (Object.keys(fieldErrors).length > 0) return { payload: null, fieldErrors };
    return {
      fieldErrors,
      payload: {
        registration: { mode: state.mode, notifySuperAdmins: state.notifySuperAdmins, notificationEmails },
        trial: {
          durationDays,
          maxUsers,
          storageGb,
          moduleKeys: state.moduleKeys,
          quotas,
          blockOnlinePayments: state.blockOnlinePayments,
          blockSms: state.blockSms,
          reminderDaysBefore: reminderDaysBefore as number[],
          retentionDays,
          deleteAfterRetention: state.deleteAfterRetention,
        },
      },
    };
  }

  async function save() {
    if (!form) return;
    const { payload, fieldErrors } = buildPayload(form);
    setErrors(fieldErrors);
    if (!payload) return;
    setSaving(true);
    try {
      const result = await sendAdminJson<{ success: boolean; item: PlatformSettingsView }>('/api/admin/platform-settings', 'PATCH', payload);
      await mutate({ success: true, item: result.item }, { revalidate: false });
      setForm(toForm(result.item));
      toast.success(t.trialSettings.saved);
    } catch (requestError) {
      toast.error(
        resolveTranslatedText(
          locale,
          requestError instanceof Error ? requestError.message : undefined,
          t.common.saveError,
          requestError instanceof AdminRequestError ? (requestError.extra as Record<string, string | number>) : undefined
        )
      );
    } finally {
      setSaving(false);
    }
  }

  const cardClass = 'rounded-2xl border-slate-200/80 bg-white shadow-sm dark:border-slate-800/70 dark:bg-slate-950/40';

  if (isLoading && !form) {
    return (
      <div className="space-y-4" role="status" aria-label={t.common.loading}>
        <Skeleton className="h-40 rounded-2xl" />
        <Skeleton className="h-96 rounded-2xl" />
      </div>
    );
  }
  if (error || !form) {
    return (
      <Card className={cardClass}>
        <CardContent className="space-y-3 p-6">
          <ErrorMessage message={error?.message || t.common.loadError} />
          <Button type="button" variant="outline" className="h-10" onClick={() => void mutate()}>
            {t.common.retry}
          </Button>
        </CardContent>
      </Card>
    );
  }

  const fieldError = (key: string) => (errors[key] ? <p className="text-xs text-destructive">{errors[key]}</p> : null);

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
      data-testid="admin-trial-settings"
    >
      <Card className={cardClass}>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <CardTitle className="font-heading text-xl">
              <h2>{t.trialSettings.title}</h2>
            </CardTitle>
            <CardDescription>{t.trialSettings.description}</CardDescription>
            {settings?.updatedAt ? (
              <p className="text-xs text-muted-foreground">
                {t.trialSettings.lastUpdated}: {new Date(settings.updatedAt).toLocaleString(locale === 'fr' ? 'fr-FR' : 'en-GB')}
              </p>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" className="h-10 rounded-full" onClick={() => settings && setForm(toForm(settings))} disabled={saving}>
              <RefreshCw className="size-4" />
              {t.common.cancel}
            </Button>
            <Button type="submit" className="h-10 rounded-full" disabled={saving} data-testid="admin-trial-settings-save">
              <Save className="size-4" />
              {saving ? t.common.saving : t.common.save}
            </Button>
          </div>
        </CardHeader>
      </Card>

      <Card className={cardClass}>
        <CardHeader>
          <CardTitle className="font-heading text-lg">
            <h3>{t.trialSettings.registrationTitle}</h3>
          </CardTitle>
          <CardDescription>{t.trialSettings.registrationDescription}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <fieldset className="space-y-2">
            <legend className="mb-2 text-sm font-medium">{t.trialSettings.mode}</legend>
            <RadioGroup value={form.mode} onValueChange={(value) => update('mode', value as RegistrationMode)}>
              {REGISTRATION_MODES.map((mode) => (
                <div key={mode} className="flex items-center gap-2">
                  <RadioGroupItem id={`registration-mode-${mode}`} value={mode} />
                  <Label htmlFor={`registration-mode-${mode}`} className="font-normal">
                    {t.trialSettings.modes[mode]}
                  </Label>
                </div>
              ))}
            </RadioGroup>
          </fieldset>
          <div className="flex items-center gap-3">
            <Switch id="notify-super-admins" checked={form.notifySuperAdmins} onCheckedChange={(checked) => update('notifySuperAdmins', checked)} />
            <Label htmlFor="notify-super-admins" className="font-normal">
              {t.trialSettings.notifySuperAdmins}
            </Label>
          </div>
          <div className="max-w-xl space-y-1.5">
            <Label htmlFor="notification-emails">{t.trialSettings.notificationEmails}</Label>
            <Input id="notification-emails" value={form.notificationEmails} onChange={(event) => update('notificationEmails', event.target.value)} placeholder="sales@example.com" aria-invalid={Boolean(errors.notificationEmails)} />
            <p className="text-xs text-muted-foreground">{t.trialSettings.notificationEmailsHint}</p>
            {fieldError('notificationEmails')}
          </div>
        </CardContent>
      </Card>

      <Card className={cardClass}>
        <CardHeader>
          <CardTitle className="font-heading text-lg">
            <h3>{t.trialSettings.trialTitle}</h3>
          </CardTitle>
          <CardDescription>{t.trialSettings.trialDescription}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-3">
            {(
              [
                ['durationDays', t.trialSettings.durationDays],
                ['maxUsers', t.trialSettings.maxUsers],
                ['storageGb', t.trialSettings.storageGb],
              ] as const
            ).map(([key, label]) => (
              <div key={key} className="space-y-1.5">
                <Label htmlFor={`trial-${key}`}>{label}</Label>
                <Input id={`trial-${key}`} inputMode="decimal" value={form[key]} onChange={(event) => update(key, event.target.value)} aria-invalid={Boolean(errors[key])} />
                {fieldError(key)}
              </div>
            ))}
          </div>

          <section className="space-y-2">
            <h4 className="text-sm font-semibold">{t.trialSettings.modulesTitle}</h4>
            <p className="text-xs text-muted-foreground">{t.trialSettings.modulesDescription}</p>
            <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {sellable.map((module) => {
                const checked = form.moduleKeys.includes(module.key);
                return (
                  <li key={module.key} className="flex items-center gap-2 rounded-xl border border-slate-200/80 px-3 py-2 dark:border-slate-800/70">
                    <Checkbox
                      id={`trial-module-${module.key}`}
                      checked={checked}
                      onCheckedChange={(value) =>
                        update('moduleKeys', value === true ? [...form.moduleKeys, module.key] : form.moduleKeys.filter((key) => key !== module.key))
                      }
                    />
                    <Label htmlFor={`trial-module-${module.key}`} className="font-normal">
                      {module.name}
                    </Label>
                  </li>
                );
              })}
            </ul>
          </section>

          <section className="space-y-2">
            <h4 className="text-sm font-semibold">{t.trialSettings.quotasTitle}</h4>
            <p className="text-xs text-muted-foreground">{t.trialSettings.quotasDescription}</p>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              {TRIAL_QUOTA_METRICS.map((metric) => (
                <div key={metric} className="space-y-1.5">
                  <Label htmlFor={`quota-${metric}`} className="text-xs">
                    {t.metrics[metric]}
                  </Label>
                  <Input
                    id={`quota-${metric}`}
                    inputMode="numeric"
                    value={form.quotas[metric]}
                    placeholder={t.common.unlimited}
                    onChange={(event) => update('quotas', { ...form.quotas, [metric]: event.target.value })}
                    aria-invalid={Boolean(errors[`quota.${metric}`])}
                  />
                  {fieldError(`quota.${metric}`)}
                </div>
              ))}
            </div>
          </section>

          <section className="space-y-3">
            <h4 className="text-sm font-semibold">{t.trialSettings.restrictionsTitle}</h4>
            <div className="flex items-center gap-3">
              <Switch id="block-online-payments" checked={form.blockOnlinePayments} onCheckedChange={(checked) => update('blockOnlinePayments', checked)} />
              <Label htmlFor="block-online-payments" className="font-normal">
                {t.trialSettings.blockOnlinePayments}
              </Label>
            </div>
            <div className="flex items-center gap-3">
              <Switch id="block-sms" checked={form.blockSms} onCheckedChange={(checked) => update('blockSms', checked)} />
              <Label htmlFor="block-sms" className="font-normal">
                {t.trialSettings.blockSms}
              </Label>
            </div>
          </section>

          <section className="space-y-3">
            <h4 className="text-sm font-semibold">{t.trialSettings.endTitle}</h4>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="reminder-days">{t.trialSettings.reminderDaysBefore}</Label>
                <Input id="reminder-days" value={form.reminderDaysBefore} onChange={(event) => update('reminderDaysBefore', event.target.value)} aria-invalid={Boolean(errors.reminderDaysBefore)} />
                <p className="text-xs text-muted-foreground">{t.trialSettings.reminderDaysBeforeHint}</p>
                {fieldError('reminderDaysBefore')}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="retention-days">{t.trialSettings.retentionDays}</Label>
                <Input id="retention-days" inputMode="numeric" value={form.retentionDays} onChange={(event) => update('retentionDays', event.target.value)} aria-invalid={Boolean(errors.retentionDays)} />
                <p className="text-xs text-muted-foreground">{t.trialSettings.retentionHint}</p>
                {fieldError('retentionDays')}
              </div>
            </div>
            <div className="flex items-start gap-3">
              <Switch id="delete-after-retention" checked={form.deleteAfterRetention} onCheckedChange={(checked) => update('deleteAfterRetention', checked)} className="mt-0.5" />
              <div>
                <Label htmlFor="delete-after-retention" className="font-normal">
                  {t.trialSettings.deleteAfterRetention}
                </Label>
                <p className="text-xs text-muted-foreground">{t.trialSettings.deleteAfterRetentionHint}</p>
              </div>
            </div>
          </section>
        </CardContent>
      </Card>

      <div className="flex justify-end">
        <Button type="submit" className="h-10 rounded-full" disabled={saving}>
          <Save className="size-4" />
          {saving ? t.common.saving : t.common.save}
        </Button>
      </div>
    </form>
  );
}
