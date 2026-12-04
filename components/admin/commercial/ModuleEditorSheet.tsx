'use client';

/**
 * M09/F3: module edit drawer (Sheet on desktop, bottom Drawer on phones). Names / descriptions EN + FR, category (core
 * locked), dependsOn, visibility + company picker, prices typed in euros (sent as integer cents), trial days, quotas,
 * active. Only changed keys are sent (buildModulePatch), checked with the API's own updateModuleSchema first.
 */
import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';

import { ResponsivePanel } from '@/components/business/ResponsivePanel';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { CompanyPicker } from '@/components/admin/commercial/CompanyPicker';
import type { CommercialMessages } from '@/components/admin/commercial/messages';
import { TextField } from '@/components/admin/commercial/shared';
import { AdminRequestError, sendAdminJson, type AdminModule } from '@/hooks/useAdminCommercial';
import { resolveTranslatedText } from '@/lib/i18n/messages';
import { buildModulePatch, moduleLabel, moduleToDraft, type DraftErrors, type ModuleDraft, type UiLocale } from '@/lib/modules/admin-commercial-ui';
import { updateModuleSchema } from '@/validators/admin-commercial.schema';

export function ModuleEditorSheet({
  module,
  modules,
  open,
  onOpenChange,
  onSaved,
  locale,
  t,
}: {
  module: AdminModule | null;
  modules: AdminModule[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
  locale: UiLocale;
  t: CommercialMessages;
}) {
  return (
    <ResponsivePanel open={open} onOpenChange={onOpenChange} title={t.modules.editTitle} description={t.modules.editDescription} testId="admin-module-editor">
      {module ? <ModuleEditorForm key={module.key} module={module} modules={modules} onSaved={onSaved} onCancel={() => onOpenChange(false)} locale={locale} t={t} /> : null}
    </ResponsivePanel>
  );
}

function ModuleEditorForm({
  module,
  modules,
  onSaved,
  onCancel,
  locale,
  t,
}: {
  module: AdminModule;
  modules: AdminModule[];
  onSaved: () => void;
  onCancel: () => void;
  locale: UiLocale;
  t: CommercialMessages;
}) {
  const [draft, setDraft] = useState<ModuleDraft>(() => moduleToDraft(module, locale));
  const [errors, setErrors] = useState<DraftErrors>({});
  const [serverErrors, setServerErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const isCore = module.category === 'core';
  const id = (field: string) => `module-${module.key}-${field}`;
  const update = <K extends keyof ModuleDraft>(field: K, value: ModuleDraft[K]) => setDraft((current) => ({ ...current, [field]: value }));
  const dependencyCandidates = modules.filter((entry) => entry.key !== module.key);

  async function save() {
    const result = buildModulePatch(module, draft);
    if (!result.ok) {
      setErrors(result.errors);
      toast.error(t.common.fixErrors);
      return;
    }
    setErrors({});
    setServerErrors([]);
    if (!result.payload) {
      toast.info(t.common.nothingChanged);
      return;
    }
    const parsed = updateModuleSchema.safeParse(result.payload);
    if (!parsed.success) {
      setServerErrors(parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${resolveTranslatedText(locale, issue.message)}`));
      return;
    }
    setSaving(true);
    try {
      await sendAdminJson(`/api/admin/modules/${module.key}`, 'PATCH', result.payload);
      toast.success(t.common.saved);
      onSaved();
    } catch (error) {
      const message = resolveTranslatedText(locale, error instanceof Error ? error.message : undefined, t.common.saveError);
      if (error instanceof AdminRequestError) {
        setServerErrors(Object.entries(error.fieldErrors).flatMap(([field, messages]) => messages.map((entry) => `${field}: ${resolveTranslatedText(locale, entry)}`)));
      }
      toast.error(message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      className="space-y-5 pt-2"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <p className="font-mono text-xs text-slate-700 dark:text-slate-300">{module.key}</p>
      {!module.persisted ? <p className="text-xs text-slate-700 dark:text-slate-300">{t.modules.notSeeded}</p> : null}

      <div className="grid gap-3 sm:grid-cols-2">
        <TextField id={id('name-en')} label={t.modules.nameEn} value={draft.nameEn} onChange={(value) => update('nameEn', value)} t={t} />
        <TextField id={id('name-fr')} label={t.modules.nameFr} value={draft.nameFr} onChange={(value) => update('nameFr', value)} t={t} />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={id('description-en')}>{t.modules.descriptionEn}</Label>
          <Textarea id={id('description-en')} value={draft.descriptionEn} onChange={(event) => update('descriptionEn', event.target.value)} rows={3} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={id('description-fr')}>{t.modules.descriptionFr}</Label>
          <Textarea id={id('description-fr')} value={draft.descriptionFr} onChange={(event) => update('descriptionFr', event.target.value)} rows={3} />
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          {isCore ? (
            <>
              <p className="text-sm font-medium">{t.modules.category}</p>
              <p className="rounded-lg border border-slate-200 px-3 py-2 text-sm dark:border-slate-800">
                {t.categories.core} · {t.modules.coreLocked}
              </p>
            </>
          ) : (
            <>
            <Label htmlFor={id('category')}>{t.modules.category}</Label>
            <Select value={draft.category} onValueChange={(value) => update('category', value as ModuleDraft['category'])}>
              <SelectTrigger id={id('category')} className="h-10 w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="addon">{t.categories.addon}</SelectItem>
                <SelectItem value="premium">{t.categories.premium}</SelectItem>
              </SelectContent>
            </Select>
            </>
          )}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={id('visibility')}>{t.modules.visibility}</Label>
          <Select value={draft.visibility} onValueChange={(value) => update('visibility', value as ModuleDraft['visibility'])}>
            <SelectTrigger id={id('visibility')} className="h-10 w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="public">{t.visibilities.public}</SelectItem>
              <SelectItem value="private">{t.visibilities.private}</SelectItem>
              <SelectItem value="company_specific">{t.visibilities.company_specific}</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {draft.visibility === 'company_specific' ? (
        <CompanyPicker id={id('companies')} value={draft.allowedCompanyIds} onChange={(ids) => update('allowedCompanyIds', ids)} error={errors.allowedCompanyIds} t={t} />
      ) : null}

      {!isCore ? (
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{t.modules.dependsOn}</legend>
          <p className="text-xs text-muted-foreground">{t.modules.dependsOnHint}</p>
          <div className="grid gap-1 sm:grid-cols-2">
            {dependencyCandidates
              .filter((entry) => entry.category !== 'core')
              .map((entry) => {
                const checkboxId = id(`depends-${entry.key}`);
                return (
                  <div key={entry.key} className="flex min-h-11 items-center gap-2">
                    <Checkbox
                      id={checkboxId}
                      checked={draft.dependsOn.includes(entry.key)}
                      onCheckedChange={(checked) =>
                        update('dependsOn', checked === true ? [...draft.dependsOn, entry.key] : draft.dependsOn.filter((key) => key !== entry.key))
                      }
                    />
                    <Label htmlFor={checkboxId} className="font-normal">
                      {moduleLabel(entry.key, modules, locale)}
                    </Label>
                  </div>
                );
              })}
          </div>
        </fieldset>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-3">
        <TextField id={id('monthly')} label={t.modules.monthlyPrice} value={draft.monthly} onChange={(value) => update('monthly', value)} error={errors.monthly} inputMode="decimal" hint={t.common.euroHint} t={t} />
        <TextField id={id('yearly')} label={t.modules.yearlyPrice} value={draft.yearly} onChange={(value) => update('yearly', value)} error={errors.yearly} inputMode="decimal" t={t} />
        <TextField id={id('trial')} label={`${t.modules.trialDays} (${t.common.days})`} value={draft.trialDays} onChange={(value) => update('trialDays', value)} error={errors.trialDays} inputMode="numeric" t={t} />
      </div>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{t.modules.quotas}</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField id={id('quota-storage')} label={t.modules.quotaStorageGb} value={draft.quotaStorageGb} onChange={(value) => update('quotaStorageGb', value)} error={errors['quota.storageGb']} inputMode="numeric" t={t} />
          <TextField id={id('quota-voice')} label={t.modules.quotaVoiceMinutes} value={draft.quotaVoiceMinutes} onChange={(value) => update('quotaVoiceMinutes', value)} error={errors['quota.voiceMinutes']} inputMode="numeric" t={t} />
          <TextField id={id('quota-video')} label={t.modules.quotaVideoMinutes} value={draft.quotaVideoMinutes} onChange={(value) => update('quotaVideoMinutes', value)} error={errors['quota.videoMinutes']} inputMode="numeric" t={t} />
          <TextField
            id={id('quota-ai')}
            label={t.modules.quotaAiTranscriptionMinutes}
            value={draft.quotaAiTranscriptionMinutes}
            onChange={(value) => update('quotaAiTranscriptionMinutes', value)}
            error={errors['quota.aiTranscriptionMinutes']}
            inputMode="numeric"
            t={t}
          />
        </div>
      </fieldset>

      <div className="flex min-h-11 items-center justify-between gap-3 rounded-xl border border-slate-200 px-3 py-2 dark:border-slate-800">
        <Label htmlFor={id('active')} className="font-normal">
          {t.modules.isActive}
        </Label>
        <Switch id={id('active')} checked={draft.isActive} disabled={isCore} onCheckedChange={(checked) => update('isActive', checked)} />
      </div>

      {serverErrors.length > 0 ? (
        <ul role="alert" className="space-y-1 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-200">
          {serverErrors.map((entry) => (
            <li key={entry}>{entry}</li>
          ))}
        </ul>
      ) : null}

      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" className="h-11" onClick={onCancel}>
          {t.common.cancel}
        </Button>
        <Button type="submit" className="h-11" disabled={saving} data-testid="admin-module-save">
          {saving ? <Loader2 className="size-4 animate-spin" /> : null}
          {saving ? t.common.saving : t.common.save}
        </Button>
      </div>
    </form>
  );
}
