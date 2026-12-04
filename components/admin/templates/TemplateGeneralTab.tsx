'use client';

import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import type { Locale } from '@/components/providers/locale-provider';
import type { EditorDraft } from '@/lib/templates/template-editor';

import type { AdminPlanOption } from './template-admin-api';
import { templateAdminMessages } from './template-admin-text';

const NO_PLAN = '__none__';

function FieldError({ message }: { message?: string }) {
  return message ? <p className="text-xs text-destructive">{message}</p> : null;
}

/** M09/F5 "General" tab: names, descriptions, icon, sort order, suggested plan, company defaults. */
export function TemplateGeneralTab({
  draft,
  locale,
  plans,
  errors,
  onChange,
}: {
  draft: EditorDraft;
  locale: Locale;
  plans: AdminPlanOption[];
  errors: Record<string, string>;
  onChange: (patch: Partial<EditorDraft>) => void;
}) {
  const t = templateAdminMessages[locale].general;
  const planOptions = draft.suggestedPlanKey && !plans.some((plan) => plan.key === draft.suggestedPlanKey) ? [...plans, { key: draft.suggestedPlanKey, name: { en: draft.suggestedPlanKey, fr: draft.suggestedPlanKey }, isActive: false }] : plans;
  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="tpl-name-en">{t.nameEn}</Label>
          <Input id="tpl-name-en" data-testid="tpl-name-en" maxLength={80} value={draft.name.en} aria-invalid={errors['name.en'] ? true : undefined} onChange={(event) => onChange({ name: { ...draft.name, en: event.target.value } })} />
          <FieldError message={errors['name.en']} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="tpl-name-fr">{t.nameFr}</Label>
          <Input id="tpl-name-fr" data-testid="tpl-name-fr" maxLength={80} value={draft.name.fr} aria-invalid={errors['name.fr'] ? true : undefined} onChange={(event) => onChange({ name: { ...draft.name, fr: event.target.value } })} />
          <FieldError message={errors['name.fr']} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="tpl-description-en">{t.descriptionEn}</Label>
          <Textarea id="tpl-description-en" rows={3} maxLength={500} value={draft.description.en} onChange={(event) => onChange({ description: { ...draft.description, en: event.target.value } })} />
          <FieldError message={errors['description.en']} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="tpl-description-fr">{t.descriptionFr}</Label>
          <Textarea id="tpl-description-fr" rows={3} maxLength={500} value={draft.description.fr} onChange={(event) => onChange({ description: { ...draft.description, fr: event.target.value } })} />
          <FieldError message={errors['description.fr']} />
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <div className="space-y-1.5">
          <Label htmlFor="tpl-icon">{t.icon}</Label>
          <Input id="tpl-icon" maxLength={40} className="font-mono" aria-describedby="tpl-icon-help" value={draft.icon} onChange={(event) => onChange({ icon: event.target.value })} />
          <p id="tpl-icon-help" className="text-xs text-muted-foreground">
            {t.iconHelp}
          </p>
          <FieldError message={errors.icon} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="tpl-sort-order">{t.sortOrder}</Label>
          <Input id="tpl-sort-order" inputMode="numeric" value={draft.sortOrder} onChange={(event) => onChange({ sortOrder: event.target.value })} />
          <FieldError message={errors.sortOrder} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="tpl-plan">{t.suggestedPlan}</Label>
          <Select value={draft.suggestedPlanKey ?? NO_PLAN} onValueChange={(value) => onChange({ suggestedPlanKey: value === NO_PLAN ? null : value })}>
            <SelectTrigger id="tpl-plan" className="min-h-11 w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_PLAN}>{t.noPlan}</SelectItem>
              {planOptions.map((plan) => (
                <SelectItem key={plan.key} value={plan.key}>
                  {plan.name[locale] || plan.name.en}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FieldError message={errors.suggestedPlanKey} />
        </div>
      </div>

      <fieldset className="space-y-4 rounded-lg border border-border/60 p-4">
        <legend className="px-1 text-sm font-medium">{t.defaultsTitle}</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="tpl-payment-terms">{t.paymentTerms}</Label>
            <Input id="tpl-payment-terms" inputMode="numeric" value={draft.paymentTermsDays} onChange={(event) => onChange({ paymentTermsDays: event.target.value })} />
            <FieldError message={errors['defaults.paymentTermsDays']} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="tpl-vat-rate">{t.vatRate}</Label>
            <Input id="tpl-vat-rate" inputMode="decimal" value={draft.defaultVatRate} onChange={(event) => onChange({ defaultVatRate: event.target.value })} />
            <FieldError message={errors['defaults.defaultVatRate']} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="tpl-legal-en">{t.legalEn}</Label>
            <Textarea id="tpl-legal-en" rows={3} maxLength={4000} value={draft.legalMentions.en} onChange={(event) => onChange({ legalMentions: { ...draft.legalMentions, en: event.target.value } })} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="tpl-legal-fr">{t.legalFr}</Label>
            <Textarea id="tpl-legal-fr" rows={3} maxLength={4000} value={draft.legalMentions.fr} onChange={(event) => onChange({ legalMentions: { ...draft.legalMentions, fr: event.target.value } })} />
          </div>
        </div>
      </fieldset>
    </div>
  );
}
