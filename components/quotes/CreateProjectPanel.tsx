'use client';

/**
 * M04/F4: "Create project" from an accepted/signed quote (side sheet on desktop, bottom drawer on mobile). The name
 * and the site address are prefilled from the quote's client; POST /api/quotes/[id]/create-project creates the
 * project, its work items and the tender link in one transaction, or returns the existing project (idempotent).
 */
import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';

import { toast } from 'sonner';
import useSWR from 'swr';

import { ResponsivePanel } from '@/components/business/ResponsivePanel';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { CountrySelect } from '@/components/ui/country-select';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { apiFieldErrors, apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { fetchJson } from '@/hooks/useCustomFields';
import { useCompanyUsers } from '@/hooks/useCompanyUsers';
import { useAuthMe } from '@/hooks/useAuthMe';
import { useActiveWorkflow } from '@/hooks/useWorkflows';
import { localizedName } from '@/components/workflows/workflow-ui';
import { statusForStep, stepForStatus } from '@/lib/projects/step-status';
import { showsSiteWork } from '@/lib/industry/modules';
import { splitSiteAddress } from '@/lib/quotes/terms';
import { translate } from '@/lib/i18n/messages';
import { countryCodeOrFallback } from '@/lib/countries';
import { QUOTE_PROJECT_START_STATUSES } from '@/validators/work-item.schema';

export type QuoteForProject = {
  _id: string;
  quoteNumber: string;
  clientSnapshot: {
    fullName: string;
    companyName?: string | null;
    addressDetails?: { streetNumber?: string | null; streetName?: string | null; postalCode?: string | null; city?: string | null; country?: string | null } | null;
  };
  /** Test report v3 (I13, C6): the chantier takes the quote's subject, site address and planned dates. */
  subject?: string | null;
  siteAddress?: string | null;
  plannedStartDate?: string | null;
  plannedEndDate?: string | null;
};

type FormState = {
  name: string;
  status: (typeof QUOTE_PROJECT_START_STATUSES)[number];
  street: string;
  postalCode: string;
  city: string;
  country: string;
  startDate: string;
  endDate: string;
  supervisorId: string;
  teamUserIds: string[];
  includeMaterialsFromQuote: boolean;
};

/** Client report 17 Dec 2026 (R14): the quote is signed, so the chantier never starts at « Prospect » (draft). */
export function isQuoteProjectStartStatus(status: string | null | undefined): status is FormState['status'] {
  return (QUOTE_PROJECT_START_STATUSES as readonly string[]).includes(status ?? '');
}

/**
 * Name = the quote's subject, else "<client> · <quote number>"; site = the quote's site address, else the client's
 * address; dates = the quote's planned dates. Client report 17 Dec 2026 (R15): the country becomes an ISO code
 * (« Luxembourg » → LU, French / English names, any case or accents), else the company's country, else empty.
 */
export function initialProjectForm(quote: QuoteForProject, companyCountry?: string | null): FormState {
  const client = quote.clientSnapshot.companyName?.trim() || quote.clientSnapshot.fullName.trim();
  const address = quote.clientSnapshot.addressDetails ?? {};
  const site = splitSiteAddress(quote.siteAddress);
  const country = (site ? site.country : address.country ?? '').trim();
  return {
    name: (quote.subject?.trim() || `${client} · ${quote.quoteNumber}`).slice(0, 140),
    status: 'planned',
    street: site ? site.street : [address.streetNumber, address.streetName].map((part) => (part ?? '').trim()).filter(Boolean).join(' '),
    postalCode: site ? site.postalCode : (address.postalCode ?? '').trim(),
    city: site ? site.city : (address.city ?? '').trim(),
    country: countryCodeOrFallback(country, companyCountry) ?? (/^[A-Za-z]{2}$/.test(country) ? country.toUpperCase() : ''),
    startDate: quote.plannedStartDate ? String(quote.plannedStartDate).slice(0, 10) : '',
    endDate: quote.plannedEndDate ? String(quote.plannedEndDate).slice(0, 10) : '',
    supervisorId: '',
    teamUserIds: [],
    includeMaterialsFromQuote: true,
  };
}

export function CreateProjectPanel({ quote, open, onOpenChange }: { quote: QuoteForProject; open: boolean; onOpenChange: (open: boolean) => void }) {
  const router = useRouter();
  const { locale } = useLocale();
  const { user: me } = useAuthMe();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `quoteProject.ui.${key}`, vars);
  const p = (key: string) => translate(locale, `projects.ui.${key}`);
  const [state, setState] = useState<FormState>(() => initialProjectForm(quote));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const { users } = useCompanyUsers(open);
  const team = useMemo(() => users ?? [], [users]);
  // Client report: the site manager defaults to the person creating the project when they are in the team.
  const meInTeam = Boolean(me?.id && team.some((member) => member._id === me.id));
  const [supervisorTouched, setSupervisorTouched] = useState(false);
  const supervisorValue = supervisorTouched || state.supervisorId ? state.supervisorId : meInTeam && me ? me.id : '';

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setState((prev) => ({ ...prev, [key]: value }));
  // Client report 17 Dec 2026 (R15): no recognised country on the quote / client → the company's (until changed).
  const { data: profile } = useSWR<{ profile?: { country?: string | null } }>(open ? '/api/cprofile' : null, fetchJson, { revalidateOnFocus: false });
  const [countryTouched, setCountryTouched] = useState(false);
  const countryValue = countryTouched || state.country ? state.country : (countryCodeOrFallback(null, profile?.profile?.country) ?? '');
  // Client report B8: a trade with project steps picks the step people will see (Signé, Préparation, En cours…).
  const { workflow } = useActiveWorkflow('project');
  const stepOptions = useMemo(
    () =>
      workflow
        ? [...workflow.steps]
            .sort((a, b) => a.order - b.order)
            // Client report 17 Dec 2026 (R14): « Prospect » (draft) steps are not offered for a signed quote.
            .filter((step) => isQuoteProjectStartStatus(statusForStep(workflow, step.key)))
        : [],
    [workflow]
  );
  const [chosenStep, setChosenStep] = useState<string>('');
  const stepValue = chosenStep || (workflow ? (stepForStatus(workflow, state.status) ?? '') : '');
  const fieldError = (key: string) => (errors[key] ? <p className="text-xs text-destructive">{errors[key]}</p> : null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setErrors({});
    const site = { street: state.street, postalCode: state.postalCode, city: state.city, country: countryValue };
    const body: Record<string, unknown> = {
      name: state.name,
      status: state.status,
      ...(workflow && stepValue ? { workflowStep: stepValue } : {}),
      startDate: state.startDate || null,
      endDate: state.endDate || null,
      includeMaterialsFromQuote: state.includeMaterialsFromQuote,
      // Without a typed address the server takes the client's (same values as the prefill).
      ...(Object.values(site).some((value) => value.trim() !== '') ? { siteAddress: site } : {}),
      ...(users ? { supervisorId: supervisorValue || null, teamUserIds: [...new Set([...(supervisorValue ? [supervisorValue] : []), ...state.teamUserIds])] } : {}),
    };
    const result = await sendBusinessRequest<{ project: { _id: string; number: string }; alreadyExisted: boolean; workItemCount: number }>(
      `/api/quotes/${quote._id}/create-project`,
      'POST',
      body
    );
    setSaving(false);
    if (!result.ok) {
      setErrors(apiFieldErrors(locale, result.errors));
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    const { project, alreadyExisted, workItemCount } = result.data;
    toast.success(alreadyExisted ? t('alreadyExisted', { number: project.number }) : t('created', { number: project.number, count: workItemCount }));
    onOpenChange(false);
    router.push(`/projects/${project._id}`);
  }

  return (
    <ResponsivePanel open={open} onOpenChange={onOpenChange} title={t('title')} description={t('description')} testId="quote-project-panel">
      <form className="space-y-4" onSubmit={submit} noValidate>
        <div className="space-y-1.5">
          <Label htmlFor="quote-project-name">{t('name')}</Label>
          <Input id="quote-project-name" data-testid="quote-project-name" value={state.name} maxLength={140} onChange={(event) => set('name', event.target.value)} />
          {fieldError('name')}
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="quote-project-status">{workflow && stepOptions.length > 0 ? (locale === 'fr' ? 'Étape de départ' : 'Starting step') : t('status')}</Label>
          {workflow && stepOptions.length > 0 ? (
            <select
              id="quote-project-status"
              data-testid="quote-project-step"
              className="h-10 w-full rounded-md border bg-background px-2 text-sm"
              value={stepValue}
              onChange={(event) => {
                const key = event.target.value;
                setChosenStep(key);
                const status = statusForStep(workflow, key);
                if (isQuoteProjectStartStatus(status)) set('status', status);
              }}
            >
              {stepOptions.map((step) => (
                <option key={step.key} value={step.key}>
                  {localizedName(step.label, locale) || step.key}
                </option>
              ))}
            </select>
          ) : (
          <select
            id="quote-project-status"
            data-testid="quote-project-status"
            className="h-10 w-full rounded-md border bg-background px-2 text-sm"
            value={state.status}
            onChange={(event) => set('status', event.target.value as FormState['status'])}
          >
            {QUOTE_PROJECT_START_STATUSES.map((status) => (
              <option key={status} value={status}>
                {t(`statuses.${status}`)}
              </option>
            ))}
          </select>
          )}
          {fieldError('workflowStep')}
        </div>

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{t(showsSiteWork(me) ? 'siteAddressConstruction' : 'siteAddress')}</legend>
          <p className="text-xs text-muted-foreground">{t('siteHint')}</p>
          {!quote.siteAddress?.trim() ? (
            // Client report I7: say where the prefilled address comes from when the quote has no site address.
            <p className="rounded-md border border-amber-300 bg-amber-50 px-2 py-1.5 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100" data-testid="quote-project-site-from-client">
              {locale === 'fr'
                ? "Le devis n'a pas d'adresse de chantier : l'adresse du client est reprise. Corrigez-la si les travaux ont lieu ailleurs."
                : 'The quote has no site address: the client address is used. Change it if the works take place elsewhere.'}
            </p>
          ) : null}
          <div className="space-y-1.5">
            <Label htmlFor="quote-project-street">{p('street')}</Label>
            <Input id="quote-project-street" data-testid="quote-project-street" value={state.street} maxLength={200} onChange={(event) => set('street', event.target.value)} />
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_2fr_1.3fr]">
            <div className="space-y-1.5">
              <Label htmlFor="quote-project-postal">{p('postalCode')}</Label>
              <Input id="quote-project-postal" value={state.postalCode} maxLength={20} onChange={(event) => set('postalCode', event.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="quote-project-city">{p('city')}</Label>
              <Input id="quote-project-city" data-testid="quote-project-city" value={state.city} maxLength={120} onChange={(event) => set('city', event.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="quote-project-country">{p('country')}</Label>
              <CountrySelect
                id="quote-project-country"
                testId="quote-project-country"
                value={countryValue}
                locale={locale}
                onChange={(value) => {
                  setCountryTouched(true);
                  set('country', value);
                }}
              />
            </div>
          </div>
          {fieldError('siteAddress.country')}
        </fieldset>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="quote-project-start">{p('startDate')}</Label>
            <Input id="quote-project-start" type="date" value={state.startDate} onChange={(event) => set('startDate', event.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="quote-project-end">{p('endDate')}</Label>
            <Input id="quote-project-end" type="date" value={state.endDate} onChange={(event) => set('endDate', event.target.value)} />
            {fieldError('endDate')}
          </div>
        </div>

        {users ? (
          <>
            <div className="space-y-1.5">
              <Label htmlFor="quote-project-supervisor">{p('manager')}</Label>
              <select
                id="quote-project-supervisor"
                data-testid="quote-project-supervisor"
                className="h-10 w-full rounded-md border bg-background px-2 text-sm"
                value={supervisorValue}
                onChange={(event) => {
                  setSupervisorTouched(true);
                  set('supervisorId', event.target.value);
                }}
              >
                <option value="">{p('noManager')}</option>
                {team.map((user) => (
                  <option key={user._id} value={user._id}>
                    {user.name}
                  </option>
                ))}
              </select>
              {fieldError('supervisorId')}
            </div>
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">{p('team')}</legend>
              <ul className="grid max-h-48 grid-cols-1 gap-1 overflow-y-auto rounded-md border p-2 sm:grid-cols-2">
                {team.map((user) => {
                  // P3-15: the person in charge is always part of the team.
                  const isManager = user._id === supervisorValue;
                  const checked = isManager || state.teamUserIds.includes(user._id);
                  return (
                    <li key={user._id}>
                      <label className="flex min-h-9 cursor-pointer items-center gap-2 rounded px-1 text-sm hover:bg-muted">
                        <Checkbox
                          checked={checked}
                          disabled={isManager}
                          data-testid={`quote-project-team-${user._id}`}
                          onCheckedChange={(next) => set('teamUserIds', next ? [...state.teamUserIds, user._id] : state.teamUserIds.filter((id) => id !== user._id))}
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
          <p className="rounded-md bg-muted px-3 py-2 text-xs text-foreground">{p('usersUnavailable')}</p>
        )}

        <label className="flex min-h-9 cursor-pointer items-start gap-2 text-sm">
          <Checkbox
            checked={state.includeMaterialsFromQuote}
            data-testid="quote-project-materials"
            className="mt-0.5"
            onCheckedChange={(next) => set('includeMaterialsFromQuote', next === true)}
          />
          <span>{t('includeMaterials')}</span>
        </label>

        <div className="flex justify-end gap-2 pt-1">
          <Button type="submit" disabled={saving} data-testid="quote-project-submit">
            {saving ? t('submitting') : t('submit')}
          </Button>
        </div>
      </form>
    </ResponsivePanel>
  );
}
