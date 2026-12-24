'use client';

import { useCallback, useMemo, useState, type FormEvent } from 'react';
import { useDirtySnapshot, useUnsavedChangesGuard } from '@/hooks/useUnsavedChangesGuard';

import Link from 'next/link';

import { InfoIcon, Loader2Icon } from 'lucide-react';
import { toast } from 'sonner';

import { CustomFieldsSection, type CustomFieldErrors } from '@/components/custom-fields/CustomFieldsSection';
import { ResponsivePanel } from '@/components/business/ResponsivePanel';
import { useLocale } from '@/components/providers/locale-provider';
import ClientPicker from '@/components/quotes/ClientPicker';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { CountrySelect } from '@/components/ui/country-select';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { TagInput } from '@/components/ui/tag-input';
import { Textarea } from '@/components/ui/textarea';
import { apiFieldErrors, apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { useCompanyUsers } from '@/hooks/useCompanyUsers';
import { useProjects, type ProjectListItem } from '@/hooks/useProjects';
import { useAuthMe } from '@/hooks/useAuthMe';
import { showsConstruction, showsSiteWork, usesVehicles } from '@/lib/industry/modules';
import { VehiclePicker, vehiclePayload, type VehiclePickerValue } from '@/components/vehicles/VehiclePicker';
import { RepairOrderFields, repairOrderFormValue, repairOrderPayload, type RepairOrderFormValue } from '@/components/garage/RepairOrderFields';
import type { CustomFieldValues } from '@/lib/custom-fields/constants';
import { translate } from '@/lib/i18n/messages';
import { noAutofill } from '@/lib/no-autofill';

type FormState = {
  name: string;
  clientId: string;
  /** Test report v3 I22 (building trades): invoices' addressee ('' = the client) and the optional architecte. */
  billToClientId: string;
  architectClientId: string;
  description: string;
  street: string;
  postalCode: string;
  city: string;
  country: string;
  siteNotes: string;
  startDate: string;
  endDate: string;
  supervisorId: string;
  teamUserIds: string[];
  budgetAmount: string;
  budgetCost: string;
  budgetHours: string;
  tags: string[];
  customFields: CustomFieldValues;
  vehicle: VehiclePickerValue;
  /** Garage sector: the workshop block of a repair order. */
  repairOrder: RepairOrderFormValue;
};

/** Creation defaults (vehicle page "New repair order"). */
export type ProjectFormDefaults = { clientId?: string | null; vehicleId?: string | null; repairOrder?: Partial<RepairOrderFormValue> };

/** "YYYY-MM-DD" of a stored date (dates are stored at 00:00 UTC of the chosen day). */
export function toDayInput(value: string | null | undefined): string {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toISOString().slice(0, 10);
}

function initialState(project: ProjectListItem | null, defaults?: ProjectFormDefaults): FormState {
  const site = (project?.siteAddress ?? {}) as Record<string, string | null | undefined>;
  return {
    name: project?.name ?? '',
    clientId: project?.clientId ? String(project.clientId) : defaults?.clientId ?? '',
    billToClientId: project?.billToClientId ? String(project.billToClientId) : '',
    architectClientId: project?.architectClientId ? String(project.architectClientId) : '',
    description: typeof project?.description === 'string' ? project.description : '',
    street: site.street ?? '',
    postalCode: site.postalCode ?? '',
    city: site.city ?? '',
    country: site.country ?? 'LU',
    siteNotes: site.notes ?? '',
    startDate: toDayInput(project?.startDate),
    endDate: toDayInput(project?.endDate),
    supervisorId: project?.supervisorId ? String(project.supervisorId) : '',
    teamUserIds: (project?.teamUserIds ?? []).map(String),
    budgetAmount: project?.budget?.amountExclTax != null ? String(project.budget.amountExclTax) : '',
    budgetCost: project?.budget?.estimatedCostExclTax != null ? String(project.budget.estimatedCostExclTax) : '',
    budgetHours: project?.budget?.hours != null ? String(project.budget.hours) : '',
    tags: [...(project?.tags ?? [])],
    customFields: (project?.customFields as CustomFieldValues | undefined) ?? {},
    vehicle: project
      ? { vehicleId: project.vehicleId ? String(project.vehicleId) : null, mileageKm: project.vehicleSnapshot?.mileageKm != null ? String(project.vehicleSnapshot.mileageKm) : '' }
      : { vehicleId: defaults?.vehicleId ?? null, mileageKm: '' },
    repairOrder: { ...repairOrderFormValue(project?.repairOrder ?? null), ...(project ? {} : defaults?.repairOrder ?? {}) },
  };
}

function numberOrNull(value: string): number | null {
  const trimmed = value.trim().replace(',', '.');
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

/**
 * M03/F2: create / edit a project in a Sheet (desktop) or Drawer (mobile). The budget amount is only shown
 * (and sent) with projectFinancials; the server strips it anyway. Custom fields use the M02 section.
 */
export function ProjectForm({
  open,
  onOpenChange,
  project,
  canViewFinancials,
  onSaved,
  defaults,
  focusFieldId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  project: ProjectListItem | null;
  canViewFinancials: boolean;
  onSaved: (project: ProjectListItem) => void | Promise<void>;
  defaults?: ProjectFormDefaults;
  /** The field to show and focus when the form opens (default: the first one). */
  focusFieldId?: string;
}) {
  const { locale } = useLocale();
  const { user: me } = useAuthMe();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `projects.ui.${key}`, vars);
  const [state, setState] = useState<FormState>(() => initialState(project, defaults));
  const vehiclesOn = usesVehicles(me);
  const setVehicle = useCallback((vehicle: VehiclePickerValue) => setState((prev) => ({ ...prev, vehicle })), []);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [cfErrors, setCfErrors] = useState<CustomFieldErrors | null>(null);
  const [saving, setSaving] = useState(false);
  const { users } = useCompanyUsers(open);
  // Test report v3 I8: the tags already used on the company's latest projects, offered as suggestions.
  const { projects: recentProjects } = useProjects({ limit: 100 }, open);
  const tagSuggestions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of recentProjects) for (const tag of item.tags ?? []) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([tag]) => tag).slice(0, 30);
  }, [recentProjects]);
  const isEdit = Boolean(project);

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setState((prev) => ({ ...prev, [key]: value }));

  const knownTeam = useMemo(() => {
    // Keep members the picker cannot list (e.g. revoked users) so an edit never drops them silently.
    const map = new Map((users ?? []).map((user) => [user._id, user.name]));
    for (const member of project?.team ?? []) if (!map.has(member._id)) map.set(member._id, member.name);
    return [...map.entries()].map(([_id, name]) => ({ _id, name }));
  }, [users, project?.team]);

  function validate(): Record<string, string> {
    const out: Record<string, string> = {};
    if (!state.name.trim()) out.name = translate(locale, 'projects.validation.nameRequired');
    if (!state.clientId) out.clientId = translate(locale, 'projects.clientNotFound');
    if (!vehiclesOn && state.startDate && state.endDate && state.startDate > state.endDate) out.endDate = translate(locale, 'projects.validation.endBeforeStart');
    for (const key of ['budgetAmount', 'budgetCost', 'budgetHours'] as const) {
      const value = numberOrNull(state[key]);
      if (value !== null && Number.isNaN(value)) out[key] = translate(locale, 'projects.validation.invalidNumber');
      else if (value !== null && value < 0) out[key] = translate(locale, 'projects.validation.notNegative');
    }
    return out;
  }

  // Client spec 21 Dec 2026 §1.1 (G1): closing the panel (or leaving the page) with changes asks first.
  const snapshot = useDirtySnapshot(state, open ? (project?._id ?? 'new') : null);
  const leaveGuard = useUnsavedChangesGuard({ isDirty: open && snapshot.dirty, onSave: () => save() });
  const requestOpenChange = (next: boolean) => (next ? onOpenChange(true) : leaveGuard.requestLeave(() => onOpenChange(false)));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await save();
  }

  async function save(): Promise<boolean> {
    const local = validate();
    setErrors(local);
    if (Object.keys(local).length > 0) return false;
    setSaving(true);
    const budget: Record<string, number | null> = { hours: numberOrNull(state.budgetHours) };
    if (canViewFinancials) {
      budget.amountExclTax = numberOrNull(state.budgetAmount);
      budget.estimatedCostExclTax = numberOrNull(state.budgetCost);
    }
    const body: Record<string, unknown> = {
      name: state.name.trim(),
      clientId: state.clientId,
      description: state.description,
      siteAddress: { street: state.street, postalCode: state.postalCode, city: state.city, country: state.country.trim().toUpperCase(), notes: state.siteNotes },
      startDate: state.startDate || null,
      endDate: state.endDate || null,
      budget,
      tags: state.tags,
      customFields: state.customFields,
      ...vehiclePayload(vehiclesOn, state.vehicle),
    };
    if (vehiclesOn) {
      body.repairOrder = repairOrderPayload(state.repairOrder);
      // Garage report 18 Dec 2026 (RG3): one set of dates. A repair order's start / end are its arrival and its
      // expected completion (or collection), so lists, planning and lateness keep working without a second entry.
      // The local wall-clock day of the inputs ("YYYY-MM-DDTHH:mm"), so a late-evening time keeps its day.
      const day = (value: string) => (/^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : '');
      const ro = state.repairOrder;
      body.startDate = day(ro.arrivalAt) || state.startDate || null;
      body.endDate = day(ro.expectedCompletionAt) || day(ro.pickupAt) || state.endDate || null;
    }
    if (showsConstruction(me)) {
      body.billToClientId = state.billToClientId && state.billToClientId !== state.clientId ? state.billToClientId : null;
      body.architectClientId = state.architectClientId || null;
    }
    if (users) {
      body.supervisorId = state.supervisorId || null;
      body.teamUserIds = [...new Set([...(state.supervisorId ? [state.supervisorId] : []), ...state.teamUserIds])];
    }
    if (isEdit && project && String(project.clientId) === state.clientId) delete body.clientId;
    const result = await sendBusinessRequest<{ item: ProjectListItem }>(isEdit ? `/api/projects/${project!._id}` : '/api/projects', isEdit ? 'PATCH' : 'POST', body);
    setSaving(false);
    if (!result.ok) {
      const fieldErrors = apiFieldErrors(locale, result.errors);
      const mapped: Record<string, string> = {};
      const cf: CustomFieldErrors = {};
      for (const [field, message] of Object.entries(fieldErrors)) {
        if (field.startsWith('customFields.')) cf[field.slice('customFields.'.length)] = message;
        else if (field === 'budget.amountExclTax') mapped.budgetAmount = message;
        else if (field === 'budget.estimatedCostExclTax') mapped.budgetCost = message;
        else if (field === 'budget.hours') mapped.budgetHours = message;
        else if (field.startsWith('repairOrder.')) mapped[`ro.${field.slice('repairOrder.'.length)}`] = message;
        else mapped[field.split('.').pop() ?? field] = message;
      }
      setErrors(mapped);
      setCfErrors(Object.keys(cf).length > 0 ? cf : null);
      toast.error(apiMessageText(locale, result.message));
      return false;
    }
    const saved = result.data.item;
    toast.success(isEdit ? t('saved') : t('created', { number: saved.number }));
    await onSaved(saved);
    leaveGuard.allowLeave();
    onOpenChange(false);
    return true;
  }

  const fieldError = (key: string) =>
    errors[key] ? (
      <p className="text-xs text-destructive" id={`project-form-${key}-error`} role="alert">
        {errors[key]}
      </p>
    ) : null;

  return (
    <ResponsivePanel open={open} onOpenChange={requestOpenChange} title={isEdit ? t('editProject') : t('newProject')} testId="project-form" initialFocusSelector={focusFieldId ? `#${focusFieldId}` : undefined}>
      <form onSubmit={(event) => void submit(event)} className="space-y-5 pt-2" noValidate>
        {/* Test report v3 I8: required fields are marked. */}
        <p className="text-xs text-muted-foreground" data-testid="project-form-required-legend">
          <RequiredMark /> {t('requiredLegend')}
        </p>
        {!isEdit && showsSiteWork(me) ? (
          // Test report C4: say before creation that the work items, progress and contract total come from a quote.
          <div className="flex gap-2 rounded-lg border border-sky-200 bg-sky-50 p-3 text-sm text-sky-900 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-100" data-testid="project-form-quote-notice">
            <InfoIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
            <div className="min-w-0 space-y-1">
              <p>{t('fromQuoteNotice')}</p>
              <Link href="/quotes?status=accepted" className="font-medium underline underline-offset-2" data-testid="project-form-quote-link">
                {t('fromQuoteLink')}
              </Link>
            </div>
          </div>
        ) : null}
        <div className="space-y-1.5">
          <Label htmlFor="project-form-name">
            {t('name')} <RequiredMark />
          </Label>
          <Input
            id="project-form-name"
            data-testid="project-form-name"
            aria-required
            value={state.name}
            maxLength={140}
            onChange={(event) => set('name', event.target.value)}
            aria-invalid={Boolean(errors.name)}
            aria-describedby={errors.name ? 'project-form-name-error' : undefined}
          />
          {fieldError('name')}
        </div>

        <div className="space-y-1.5" data-testid="project-form-client">
          <Label htmlFor="project-form-client-input">
            {t('client')} <RequiredMark />
          </Label>
          <ClientPicker inputId="project-form-client-input" value={state.clientId} onChange={(clientId) => set('clientId', clientId)} onClientSelected={() => undefined} inline />
          {fieldError('clientId')}
        </div>

        {showsConstruction(me) ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5" data-testid="project-form-bill-to">
              <Label htmlFor="project-form-bill-to-input">{translate(locale, 'quoteTerms.billTo')}</Label>
              <ClientPicker
                inputId="project-form-bill-to-input"
                value={state.billToClientId}
                onChange={(clientId) => set('billToClientId', clientId)}
                onClientSelected={() => undefined}
                inline
              />
              <p className="text-xs text-muted-foreground">{translate(locale, vehiclesOn ? 'quoteTerms.billToHintGarage' : 'quoteTerms.billToHint')}</p>
              {fieldError('billToClientId')}
            </div>
            {/* Garage browser re-test 19 Dec 2026 (G9): no architect on a repair order. */}
            {vehiclesOn ? null : (
              <div className="space-y-1.5" data-testid="project-form-architect">
                <Label htmlFor="project-form-architect-input">{translate(locale, 'quoteTerms.architect')}</Label>
                <ClientPicker
                  inputId="project-form-architect-input"
                  value={state.architectClientId}
                  onChange={(clientId) => set('architectClientId', clientId)}
                  onClientSelected={() => undefined}
                  inline
                />
                {fieldError('architectClientId')}
              </div>
            )}
          </div>
        ) : null}

        <div className="space-y-1.5">
          <Label htmlFor="project-form-description">{t('description')}</Label>
          <Textarea id="project-form-description" value={state.description} maxLength={5000} rows={3} onChange={(event) => set('description', event.target.value)} />
        </div>

        <VehiclePicker clientId={state.clientId} value={state.vehicle} onChange={setVehicle} idPrefix="project-form" currentLabel={project?.vehicleSnapshot?.plate ?? null} autoSelectSingle={!project} />

        {vehiclesOn ? (
          <RepairOrderFields
            value={state.repairOrder}
            onChange={(repairOrder) => set('repairOrder', repairOrder)}
            teamUserIds={[...new Set([state.supervisorId, ...state.teamUserIds].filter(Boolean))]}
            projectId={project?._id ?? null}
            errors={Object.fromEntries(Object.entries(errors).filter(([key]) => key.startsWith('ro.')).map(([key, message]) => [key.slice(3), message]))}
          />
        ) : null}

        {/* Garage: the work happens in the workshop; the address block only shows when one was already entered. */}
        {!vehiclesOn || state.street || state.city ? (
        <fieldset className="space-y-3">
          <legend className="text-sm font-semibold">{t(showsSiteWork(me) ? 'siteAddressConstruction' : 'siteAddress')}</legend>
          <div className="space-y-1.5">
            <Label htmlFor="project-form-street">{t('street')}</Label>
            <Input id="project-form-street" {...noAutofill('site-street')} value={state.street} maxLength={200} onChange={(event) => set('street', event.target.value)} />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="project-form-postal">{t('postalCode')}</Label>
              <Input id="project-form-postal" {...noAutofill('site-postal')} value={state.postalCode} maxLength={20} onChange={(event) => set('postalCode', event.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="project-form-city">{t('city')}</Label>
              <Input id="project-form-city" {...noAutofill('site-city')} value={state.city} maxLength={120} onChange={(event) => set('city', event.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="project-form-country">{t('country')}</Label>
              <CountrySelect id="project-form-country" testId="project-form-country" value={state.country} onChange={(code) => set('country', code)} locale={locale === 'en' ? 'en' : 'fr'} mode="code" />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="project-form-site-notes">{t('siteNotes')}</Label>
            <Input id="project-form-site-notes" value={state.siteNotes} maxLength={1000} onChange={(event) => set('siteNotes', event.target.value)} />
          </div>
        </fieldset>
        ) : null}

        {vehiclesOn ? null : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="project-form-start">{t('startDate')}</Label>
            <Input id="project-form-start" type="date" value={state.startDate} onChange={(event) => set('startDate', event.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="project-form-end">{t('endDate')}</Label>
            <Input
              id="project-form-end"
              type="date"
              value={state.endDate}
              min={state.startDate || undefined}
              onChange={(event) => set('endDate', event.target.value)}
              aria-invalid={Boolean(errors.endDate)}
              aria-describedby={errors.endDate ? 'project-form-endDate-error' : undefined}
            />
            {fieldError('endDate')}
          </div>
        </div>
        )}

        {users ? (
          <>
            <div className="space-y-1.5">
              <Label htmlFor="project-form-manager">{t('manager')}</Label>
              <select
                id="project-form-manager"
                data-testid="project-form-manager"
                className="h-10 w-full rounded-md border bg-background px-2 text-sm"
                value={state.supervisorId}
                onChange={(event) => set('supervisorId', event.target.value)}
              >
                <option value="">{t('noManager')}</option>
                {users.map((user) => (
                  <option key={user._id} value={user._id}>
                    {user.name}
                  </option>
                ))}
              </select>
              {fieldError('supervisorId')}
            </div>
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">{t('team')}</legend>
              <p className="text-xs text-muted-foreground">{t('teamHint')}</p>
              <ul className="grid max-h-48 grid-cols-1 gap-1 overflow-y-auto rounded-md border p-2 sm:grid-cols-2">
                {knownTeam.map((user) => {
                  // P3-15: the person in charge is always part of the team.
                  const isManager = user._id === state.supervisorId;
                  const checked = isManager || state.teamUserIds.includes(user._id);
                  return (
                    <li key={user._id}>
                      <label className="flex min-h-9 cursor-pointer items-center gap-2 rounded px-1 text-sm hover:bg-muted">
                        <Checkbox
                          checked={checked}
                          disabled={isManager}
                          data-testid={`project-form-team-${user._id}`}
                          onCheckedChange={(next) =>
                            set('teamUserIds', next ? [...state.teamUserIds, user._id] : state.teamUserIds.filter((id) => id !== user._id))
                          }
                        />
                        <span className="truncate">{user.name}</span>
                      </label>
                    </li>
                  );
                })}
              </ul>
              {fieldError('teamUserIds')}
            </fieldset>
          </>
        ) : (
          <p className="rounded-md bg-muted/60 px-3 py-2 text-xs text-muted-foreground">{t('usersUnavailable')}</p>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {canViewFinancials ? (
            <div className="space-y-1.5">
              <Label htmlFor="project-form-budget-amount">{t(vehiclesOn ? 'budgetAmountGarage' : 'budgetAmount')}</Label>
              <Input
                id="project-form-budget-amount"
                inputMode="decimal"
                value={state.budgetAmount}
                onChange={(event) => set('budgetAmount', event.target.value)}
                aria-invalid={Boolean(errors.budgetAmount)}
              />
              {fieldError('budgetAmount')}
            </div>
          ) : null}
          {canViewFinancials ? (
            <div className="space-y-1.5">
              <Label htmlFor="project-form-budget-cost">{t('budgetCost')}</Label>
              <Input
                id="project-form-budget-cost"
                inputMode="decimal"
                value={state.budgetCost}
                onChange={(event) => set('budgetCost', event.target.value)}
                aria-invalid={Boolean(errors.budgetCost)}
                aria-describedby="project-form-budget-cost-hint"
              />
              <p id="project-form-budget-cost-hint" className="text-xs text-muted-foreground">{t('budgetCostHint')}</p>
              {fieldError('budgetCost')}
            </div>
          ) : null}
          <div className="space-y-1.5">
            <Label htmlFor="project-form-budget-hours">{vehiclesOn ? translate(locale, 'garage.repairOrder.estimatedHours') : t('budgetHours')}</Label>
            <Input
              id="project-form-budget-hours"
              inputMode="decimal"
              value={state.budgetHours}
              onChange={(event) => set('budgetHours', event.target.value)}
              aria-invalid={Boolean(errors.budgetHours)}
            />
            {fieldError('budgetHours')}
          </div>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="project-form-tags">{t('tags')}</Label>
          <TagInput
            id="project-form-tags"
            testId="project-form-tags"
            value={state.tags}
            onChange={(tags) => set('tags', tags)}
            suggestions={tagSuggestions}
            removeLabel={(tag) => t('removeTag', { tag })}
            describedBy="project-form-tags-hint"
          />
          <p id="project-form-tags-hint" className="text-xs text-muted-foreground">
            {t('tagsHint')}
          </p>
        </div>

        <CustomFieldsSection entity="project" value={state.customFields} onChange={(next) => set('customFields', next)} errors={cfErrors} disabled={saving} />

        <div className="flex flex-col-reverse gap-2 border-t pt-4 sm:flex-row sm:justify-end">
          <Button type="button" variant="outline" onClick={() => requestOpenChange(false)} disabled={saving}>
            {t('cancel')}
          </Button>
          <Button type="submit" data-testid="project-form-submit" disabled={saving}>
            {saving ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
            {saving ? t('saving') : isEdit ? t('save') : t('create')}
          </Button>
        </div>
      </form>
    </ResponsivePanel>
  );
}

/** « * » after the label of a required field (announced through aria-required on the input). */
function RequiredMark() {
  return (
    <span className="text-destructive" aria-hidden>
      *
    </span>
  );
}
