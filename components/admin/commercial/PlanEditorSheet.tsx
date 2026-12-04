'use client';

/**
 * M09/F3: plan editor drawer (create / edit / duplicate). Modules checklist grouped by category with dependency
 * auto-check (checking construction checks businessCenter and says why; unchecking a module unchecks what needs it),
 * limits, prices typed in euros (sent as integer cents), trial days, visibility, highlight, active. The body is
 * checked with the API's createPlanSchema / updatePlanSchema before it is sent.
 */
import { useMemo, useState } from 'react';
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
import { AdminRequestError, sendAdminJson, type AdminModule, type AdminPlan } from '@/hooks/useAdminCommercial';
import { resolveTranslatedText } from '@/lib/i18n/messages';
import {
  buildPlanPayload,
  duplicatePlanDraft,
  emptyPlanDraft,
  moduleLabel,
  planToDraft,
  requiredBy,
  toggleModuleSelection,
  type DraftErrors,
  type PlanDraft,
  type UiLocale,
} from '@/lib/modules/admin-commercial-ui';
import { createPlanSchema, updatePlanSchema } from '@/validators/admin-commercial.schema';

export type PlanEditorMode = { kind: 'create' } | { kind: 'edit'; plan: AdminPlan } | { kind: 'duplicate'; plan: AdminPlan };

export function PlanEditorSheet({
  mode,
  modules,
  onClose,
  onSaved,
  locale,
  t,
}: {
  mode: PlanEditorMode | null;
  modules: AdminModule[];
  onClose: () => void;
  onSaved: () => void;
  locale: UiLocale;
  t: CommercialMessages;
}) {
  const title = !mode ? t.plans.editTitle : mode.kind === 'create' ? t.plans.createTitle : mode.kind === 'duplicate' ? t.plans.duplicateTitle : t.plans.editTitle;
  const formKey = !mode ? 'none' : mode.kind === 'create' ? 'create' : `${mode.kind}-${mode.plan.key}`;
  return (
    <ResponsivePanel
      open={mode !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={title}
      description={t.plans.description}
      testId="admin-plan-editor"
    >
      {mode ? <PlanEditorForm key={formKey} mode={mode} modules={modules} onCancel={onClose} onSaved={onSaved} locale={locale} t={t} /> : null}
    </ResponsivePanel>
  );
}

function PlanEditorForm({
  mode,
  modules,
  onCancel,
  onSaved,
  locale,
  t,
}: {
  mode: PlanEditorMode;
  modules: AdminModule[];
  onCancel: () => void;
  onSaved: () => void;
  locale: UiLocale;
  t: CommercialMessages;
}) {
  const [draft, setDraft] = useState<PlanDraft>(() =>
    mode.kind === 'create' ? emptyPlanDraft() : mode.kind === 'duplicate' ? duplicatePlanDraft(mode.plan, locale) : planToDraft(mode.plan, locale)
  );
  const [errors, setErrors] = useState<DraftErrors>({});
  const [serverErrors, setServerErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const original = mode.kind === 'edit' ? mode.plan : null;
  const id = (field: string) => `plan-${field}`;
  const update = <K extends keyof PlanDraft>(field: K, value: PlanDraft[K]) => setDraft((current) => ({ ...current, [field]: value }));

  const graph = useMemo(() => modules.map((entry) => ({ key: entry.key, dependsOn: entry.dependsOn })), [modules]);
  const sellable = useMemo(() => new Set(modules.filter((entry) => entry.category !== 'core').map((entry) => entry.key)), [modules]);
  const reasons = useMemo(() => requiredBy(draft.includedModuleKeys, graph), [draft.includedModuleKeys, graph]);
  const coreModules = modules.filter((entry) => entry.category === 'core');
  const groups = (['addon', 'premium'] as const).map((category) => ({ category, items: modules.filter((entry) => entry.category === category) }));

  async function save() {
    const result = buildPlanPayload(original, draft);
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
    const parsed = (original ? updatePlanSchema : createPlanSchema).safeParse(result.payload);
    if (!parsed.success) {
      setServerErrors(parsed.error.issues.map((issue) => `${issue.path.join('.') || '—'}: ${resolveTranslatedText(locale, issue.message)}`));
      return;
    }
    setSaving(true);
    try {
      if (original) await sendAdminJson(`/api/admin/plans/${original.key}`, 'PATCH', result.payload);
      else await sendAdminJson('/api/admin/plans', 'POST', result.payload);
      toast.success(t.common.saved);
      onSaved();
    } catch (error) {
      if (error instanceof AdminRequestError) {
        setServerErrors(Object.entries(error.fieldErrors).flatMap(([field, messages]) => messages.map((entry) => `${field}: ${resolveTranslatedText(locale, entry)}`)));
      }
      toast.error(resolveTranslatedText(locale, error instanceof Error ? error.message : undefined, t.common.saveError, error instanceof AdminRequestError ? (error.extra as Record<string, string | number>) : undefined));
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
      {original ? (
        <p className="font-mono text-xs text-slate-700 dark:text-slate-300">{original.key}</p>
      ) : (
        <TextField id={id('key')} label={t.plans.key} value={draft.key} onChange={(value) => update('key', value)} error={errors.key} hint={t.plans.keyHint} t={t} testId="admin-plan-key" />
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField id={id('name-en')} label={t.plans.nameEn} value={draft.nameEn} onChange={(value) => update('nameEn', value)} error={errors.nameEn} t={t} testId="admin-plan-name-en" />
        <TextField id={id('name-fr')} label={t.plans.nameFr} value={draft.nameFr} onChange={(value) => update('nameFr', value)} error={errors.nameFr} t={t} testId="admin-plan-name-fr" />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={id('description-en')}>{t.plans.descriptionEn}</Label>
          <Textarea id={id('description-en')} value={draft.descriptionEn} onChange={(event) => update('descriptionEn', event.target.value)} rows={2} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={id('description-fr')}>{t.plans.descriptionFr}</Label>
          <Textarea id={id('description-fr')} value={draft.descriptionFr} onChange={(event) => update('descriptionFr', event.target.value)} rows={2} />
        </div>
      </div>

      <fieldset className="space-y-3">
        <legend className="text-sm font-medium">{t.plans.modules}</legend>
        <p className="text-xs text-muted-foreground">{t.plans.modulesHint}</p>
        <p className="text-xs text-slate-700 dark:text-slate-300">
          {t.plans.coreIncluded}: {coreModules.map((entry) => moduleLabel(entry.key, modules, locale)).join(', ')}
        </p>
        {groups.map((group) =>
          group.items.length === 0 ? null : (
            <div key={group.category} className="space-y-1">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-300">{t.categories[group.category]}</p>
              <div className="grid gap-1 sm:grid-cols-2">
                {group.items.map((entry) => {
                  const checkboxId = id(`module-${entry.key}`);
                  const why = reasons[entry.key];
                  return (
                    <div key={entry.key} className="flex min-h-11 items-start gap-2 py-1">
                      <Checkbox
                        id={checkboxId}
                        className="mt-0.5"
                        data-testid={`admin-plan-module-${entry.key}`}
                        checked={draft.includedModuleKeys.includes(entry.key)}
                        aria-describedby={why ? `${checkboxId}-why` : undefined}
                        onCheckedChange={(checked) => update('includedModuleKeys', toggleModuleSelection(draft.includedModuleKeys, entry.key, checked === true, graph, sellable))}
                      />
                      <div className="min-w-0">
                        <Label htmlFor={checkboxId} className="font-normal">
                          {moduleLabel(entry.key, modules, locale)}
                        </Label>
                        {why ? (
                          <p id={`${checkboxId}-why`} className="text-xs text-blue-800 dark:text-blue-200">
                            {t.plans.requiredBy(why.map((key) => moduleLabel(key, modules, locale)).join(', '))}
                          </p>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )
        )}
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{t.plans.limits}</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField id={id('max-users')} label={t.plans.maxUsers} value={draft.maxUsers} onChange={(value) => update('maxUsers', value)} error={errors.maxUsers} inputMode="numeric" t={t} />
          <TextField id={id('storage')} label={t.plans.storageGb} value={draft.storageGb} onChange={(value) => update('storageGb', value)} error={errors.storageGb} inputMode="numeric" t={t} />
        </div>
      </fieldset>

      <div className="grid gap-3 sm:grid-cols-3">
        <TextField id={id('monthly')} label={t.plans.monthlyPrice} value={draft.monthly} onChange={(value) => update('monthly', value)} error={errors.monthly} inputMode="decimal" hint={t.common.euroHint} t={t} />
        <TextField id={id('yearly')} label={t.plans.yearlyPrice} value={draft.yearly} onChange={(value) => update('yearly', value)} error={errors.yearly} inputMode="decimal" t={t} />
        <TextField id={id('trial')} label={t.plans.trialDays} value={draft.trialDays} onChange={(value) => update('trialDays', value)} error={errors.trialDays} inputMode="numeric" t={t} />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor={id('visibility')}>{t.modules.visibility}</Label>
        <Select value={draft.visibility} onValueChange={(value) => update('visibility', value as PlanDraft['visibility'])}>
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
      {draft.visibility === 'company_specific' ? (
        <CompanyPicker id={id('companies')} value={draft.allowedCompanyIds} onChange={(ids) => update('allowedCompanyIds', ids)} error={errors.allowedCompanyIds} t={t} />
      ) : null}

      <div className="flex min-h-11 items-center justify-between gap-3 rounded-xl border border-slate-200 px-3 py-2 dark:border-slate-800">
        <Label htmlFor={id('highlight')} className="font-normal">
          {t.plans.highlight}
        </Label>
        <Switch id={id('highlight')} checked={draft.highlight} onCheckedChange={(checked) => update('highlight', checked)} />
      </div>
      <div className="flex min-h-11 items-center justify-between gap-3 rounded-xl border border-slate-200 px-3 py-2 dark:border-slate-800">
        <Label htmlFor={id('active')} className="font-normal">
          {t.plans.isActive}
        </Label>
        <Switch id={id('active')} checked={draft.isActive} onCheckedChange={(checked) => update('isActive', checked)} />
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
        <Button type="submit" className="h-11" disabled={saving} data-testid="admin-plan-save">
          {saving ? <Loader2 className="size-4 animate-spin" /> : null}
          {saving ? t.common.saving : t.common.save}
        </Button>
      </div>
    </form>
  );
}
