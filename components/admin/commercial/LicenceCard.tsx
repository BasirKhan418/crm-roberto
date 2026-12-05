'use client';

/**
 * M09/F4: the company licence editor of /admin/companies/[id] + the read-only "Effective modules" list.
 * Save flow: buildLicenceChange (only what changed) → the API's subscriptionChangeSchema → POST …/preview (never saves)
 * → confirm dialog (modules gained / lost, limit and status changes) → PATCH /api/admin/subscriptions/[companyId].
 * Status select: only the transitions the API accepts are enabled (allowedTransitions); "cancelled" asks for the end
 * date and a reason (sent as `cancel`). Overrides: per module Default / Force on / Force off + required reason.
 */
import { useMemo, useRef, useState } from 'react';
import { Loader2, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';

import type { CommercialMessages } from '@/components/admin/commercial/messages';
import { InlineFieldError, LicenceStatusBadge, TextField } from '@/components/admin/commercial/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import {
  AdminRequestError,
  sendAdminJson,
  type AdminModule,
  type AdminPlan,
  type LicencePreview,
  type SubscriptionDetail,
} from '@/hooks/useAdminCommercial';
import { resolveTranslatedText } from '@/lib/i18n/messages';
import {
  buildLicenceChange,
  licenceToDraft,
  moduleLabel,
  overrideModeOf,
  statusOptions,
  type DraftErrors,
  type LicenceDraft,
  type OverrideMode,
  type UiLocale,
} from '@/lib/modules/admin-commercial-ui';
import { subscriptionChangeSchema } from '@/validators/admin-commercial.schema';

const cardClass = 'rounded-2xl border-slate-200/80 bg-white shadow-sm dark:border-slate-800/70 dark:bg-slate-950/40';

export function LicenceCard({
  companyId,
  detail,
  isLoading,
  error,
  onRetry,
  plans,
  modules,
  onSaved,
  locale,
  t,
}: {
  companyId: string;
  detail: SubscriptionDetail | null;
  isLoading: boolean;
  error?: Error;
  onRetry: () => void;
  plans: AdminPlan[];
  modules: AdminModule[];
  onSaved: () => Promise<void> | void;
  locale: UiLocale;
  t: CommercialMessages;
}) {
  return (
    <Card className={cardClass} data-testid="licence-card">
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2 font-heading text-xl">
          {t.licence.title}
          {detail ? <LicenceStatusBadge status={detail.subscription ? detail.subscription.status : null} t={t} /> : null}
        </CardTitle>
        <CardDescription>{t.licence.description}</CardDescription>
      </CardHeader>
      <CardContent>
        {isLoading && !detail ? (
          <div className="space-y-2" role="status" aria-label={t.common.loading}>
            <Skeleton className="h-10 rounded-lg" />
            <Skeleton className="h-10 rounded-lg" />
            <Skeleton className="h-24 rounded-lg" />
          </div>
        ) : error && !detail ? (
          <div className="space-y-3">
            <ErrorMessage message={error.message || t.common.loadError} />
            <Button type="button" variant="outline" className="h-10" onClick={onRetry}>
              {t.common.retry}
            </Button>
          </div>
        ) : detail ? (
          <LicenceForm
            key={`${companyId}:${detail.subscription?.updatedAt ?? (detail.subscription ? 'licence' : 'legacy')}`}
            companyId={companyId}
            detail={detail}
            plans={plans}
            modules={modules}
            onSaved={onSaved}
            locale={locale}
            t={t}
          />
        ) : null}
      </CardContent>
    </Card>
  );
}

function LicenceForm({
  companyId,
  detail,
  plans,
  modules,
  onSaved,
  locale,
  t,
}: {
  companyId: string;
  detail: SubscriptionDetail;
  plans: AdminPlan[];
  modules: AdminModule[];
  onSaved: () => Promise<void> | void;
  locale: UiLocale;
  t: CommercialMessages;
}) {
  const subscription = detail.subscription;
  const [draft, setDraft] = useState<LicenceDraft>(() => licenceToDraft(subscription));
  const [errors, setErrors] = useState<DraftErrors>({});
  const [serverErrors, setServerErrors] = useState<string[]>([]);
  const [addonToAdd, setAddonToAdd] = useState('');
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<{ payload: Record<string, unknown>; result: LicencePreview } | null>(null);
  const saveButtonRef = useRef<HTMLButtonElement | null>(null);
  const update = <K extends keyof LicenceDraft>(field: K, value: LicenceDraft[K]) => setDraft((current) => ({ ...current, [field]: value }));
  const sellable = useMemo(() => modules.filter((entry) => entry.category !== 'core'), [modules]);
  const name = (key: string) => moduleLabel(key, modules, locale);
  const currentStatus = subscription?.status ?? 'active';
  const options = statusOptions(currentStatus, detail.allowedTransitions, subscription !== null);
  const selectablePlans = plans.filter((plan) => plan.isActive || plan.key === subscription?.planKey);
  const addonCandidates = sellable.filter((entry) => !draft.addons.some((addon) => addon.moduleKey === entry.key));

  function errorMessage(error: unknown) {
    return resolveTranslatedText(
      locale,
      error instanceof Error ? error.message : undefined,
      t.common.saveError,
      error instanceof AdminRequestError ? (error.extra as Record<string, string | number>) : undefined
    );
  }

  function showServerFieldErrors(error: unknown) {
    if (error instanceof AdminRequestError) {
      setServerErrors(Object.entries(error.fieldErrors).flatMap(([field, messages]) => messages.map((entry) => `${field}: ${resolveTranslatedText(locale, entry)}`)));
    }
  }

  async function review() {
    const result = buildLicenceChange(subscription, draft);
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
    const parsed = subscriptionChangeSchema.safeParse(result.payload);
    if (!parsed.success) {
      setServerErrors(parsed.error.issues.map((issue) => `${issue.path.join('.') || '—'}: ${resolveTranslatedText(locale, issue.message)}`));
      return;
    }
    setBusy(true);
    try {
      const response = await sendAdminJson<{ success: true; item: LicencePreview }>(`/api/admin/subscriptions/${companyId}/preview`, 'POST', result.payload);
      setPreview({ payload: result.payload, result: response.item });
    } catch (error) {
      showServerFieldErrors(error);
      toast.error(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    if (!preview) return;
    setBusy(true);
    try {
      await sendAdminJson(`/api/admin/subscriptions/${companyId}`, 'PATCH', preview.payload);
      toast.success(t.licence.saved);
      setPreview(null);
      await onSaved();
    } catch (error) {
      showServerFieldErrors(error);
      toast.error(errorMessage(error));
      setPreview(null);
    } finally {
      setBusy(false);
    }
  }

  const id = (field: string) => `licence-${field}`;
  const limitText = (value: number | null) => (value === null ? t.common.unlimited : String(value));
  const diff = preview?.result.diff;

  return (
    <>
      <form
        className="space-y-5"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void review();
        }}
      >
        {!subscription ? <p className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-900 dark:border-blue-900/60 dark:bg-blue-950/30 dark:text-blue-100">{t.licence.legacyNotice}</p> : null}

        <div className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label htmlFor={id('plan')}>{t.licence.plan}</Label>
            <Select value={draft.planKey ?? '__none'} onValueChange={(value) => update('planKey', value === '__none' ? null : value)}>
              <SelectTrigger id={id('plan')} className="h-10 w-full" data-testid="licence-plan">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__none">{t.licence.noPlan}</SelectItem>
                {selectablePlans.map((plan) => (
                  <SelectItem key={plan.key} value={plan.key}>
                    {plan.name[locale] || plan.key}
                    {!plan.isActive ? ` ${t.licence.inactivePlan}` : ''}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={id('billing-cycle')}>{t.licence.billingCycle}</Label>
            <Select value={draft.billingCycle} onValueChange={(value) => update('billingCycle', value as LicenceDraft['billingCycle'])}>
              <SelectTrigger id={id('billing-cycle')} className="h-10 w-full" data-testid="licence-billing-cycle">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="monthly">{t.billingCycles.monthly}</SelectItem>
                <SelectItem value="yearly">{t.billingCycles.yearly}</SelectItem>
                <SelectItem value="custom">{t.billingCycles.custom}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={id('status')}>{t.licence.status}</Label>
            <Select value={draft.status} onValueChange={(value) => update('status', value as LicenceDraft['status'])}>
              <SelectTrigger id={id('status')} className="h-10 w-full" data-testid="licence-status" aria-describedby={id('status-hint')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {options.map((option) => (
                  <SelectItem key={option.value} value={option.value} disabled={!option.enabled}>
                    {t.statuses[option.value]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p id={id('status-hint')} className="text-xs text-muted-foreground">
              {t.licence.statusHint}
            </p>
          </div>
        </div>

        {draft.status === 'cancelled' ? (
          <div className="grid gap-3 rounded-xl border border-slate-200 p-3 sm:grid-cols-2 dark:border-slate-800">
            <TextField id={id('cancel-at')} type="date" label={t.licence.cancelAt} value={draft.cancelAt} onChange={(value) => update('cancelAt', value)} error={errors.cancelAt} hint={t.licence.cancelAtHint} t={t} />
            <TextField
              id={id('cancel-reason')}
              label={t.licence.cancellationReason}
              value={draft.cancellationReason}
              onChange={(value) => update('cancellationReason', value)}
              error={errors.cancellationReason}
              t={t}
              testId="licence-cancel-reason"
            />
          </div>
        ) : null}

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <TextField id={id('trial-ends')} type="date" label={t.licence.trialEndsAt} value={draft.trialEndsAt} onChange={(value) => update('trialEndsAt', value)} error={errors.trialEndsAt} t={t} testId="licence-trial-ends" />
          <TextField id={id('period-start')} type="date" label={t.licence.currentPeriodStart} value={draft.currentPeriodStart} onChange={(value) => update('currentPeriodStart', value)} error={errors.currentPeriodStart} t={t} />
          <TextField id={id('period-end')} type="date" label={t.licence.currentPeriodEnd} value={draft.currentPeriodEnd} onChange={(value) => update('currentPeriodEnd', value)} error={errors.currentPeriodEnd} t={t} />
          <TextField id={id('renewal')} type="date" label={t.licence.renewalDate} value={draft.renewalDate} onChange={(value) => update('renewalDate', value)} error={errors.renewalDate} t={t} />
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <TextField id={id('grace-days')} label={t.licence.graceDays} value={draft.graceDays} onChange={(value) => update('graceDays', value)} error={errors.graceDays} inputMode="numeric" t={t} />
          <TextField id={id('extra-users')} label={t.licence.extraUsers} value={draft.extraUsers} onChange={(value) => update('extraUsers', value)} error={errors.extraUsers} inputMode="numeric" t={t} />
          <TextField id={id('extra-storage')} label={t.licence.extraStorageGb} value={draft.extraStorageGb} onChange={(value) => update('extraStorageGb', value)} error={errors.extraStorageGb} inputMode="numeric" t={t} />
        </div>

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{t.licence.addons}</legend>
          {draft.addons.length === 0 ? (
            <p className="text-xs text-muted-foreground">{t.licence.noAddons}</p>
          ) : (
            <ul className="space-y-1.5">
              {draft.addons.map((addon) => (
                <li key={addon.moduleKey} className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-1.5 text-sm dark:border-slate-800" data-testid={`licence-addon-${addon.moduleKey}`}>
                  <span className="min-w-0 truncate">
                    {name(addon.moduleKey)}
                    {addon.quantity > 1 ? ` ×${addon.quantity}` : ''}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className="size-11 shrink-0"
                    aria-label={t.licence.removeAddon(name(addon.moduleKey))}
                    onClick={() => update('addons', draft.addons.filter((entry) => entry.moduleKey !== addon.moduleKey))}
                  >
                    <Trash2 className="size-4" />
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {addonCandidates.length > 0 ? (
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-48 flex-1 space-y-1.5">
                <Label htmlFor={id('addon-select')}>{t.licence.addAddon}</Label>
                <Select value={addonToAdd} onValueChange={setAddonToAdd}>
                  <SelectTrigger id={id('addon-select')} className="h-10 w-full" data-testid="licence-addon-select">
                    <SelectValue placeholder={t.licence.chooseModule} />
                  </SelectTrigger>
                  <SelectContent>
                    {addonCandidates.map((entry) => (
                      <SelectItem key={entry.key} value={entry.key}>
                        {name(entry.key)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <Button
                type="button"
                variant="outline"
                className="h-10"
                disabled={!addonToAdd}
                data-testid="licence-addon-add"
                onClick={() => {
                  if (!addonToAdd) return;
                  update('addons', [...draft.addons, { moduleKey: addonToAdd, quantity: 1 }]);
                  setAddonToAdd('');
                }}
              >
                <Plus className="size-4" />
                {t.licence.add}
              </Button>
            </div>
          ) : null}
        </fieldset>

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{t.licence.overrides}</legend>
          <p className="text-xs text-muted-foreground">{t.licence.overridesHint}</p>
          <ul className="grid gap-2 lg:grid-cols-2">
            {sellable.map((entry) => {
              const mode = overrideModeOf(draft, entry.key);
              const groupId = id(`override-${entry.key}`);
              const reasonError = errors[`override.${entry.key}`];
              return (
                <li
                  key={entry.key}
                  className={`space-y-2 rounded-lg border px-3 py-2 ${mode === 'default' ? 'border-slate-200 dark:border-slate-800' : 'border-amber-300 bg-amber-50/40 dark:border-amber-900/60 dark:bg-amber-950/20'}`}
                >
                  <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
                    <span id={`${groupId}-label`} className="min-w-0 text-sm font-medium sm:truncate">
                      {name(entry.key)}
                    </span>
                    <RadioGroup
                      value={mode}
                      aria-labelledby={`${groupId}-label`}
                      className="flex shrink-0 flex-wrap gap-x-4 gap-y-0 sm:flex-nowrap sm:gap-x-3"
                      data-testid={`licence-override-${entry.key}`}
                      onValueChange={(value) =>
                        setDraft((current) => ({
                          ...current,
                          overrides: { ...current.overrides, [entry.key]: { mode: value as OverrideMode, reason: current.overrides[entry.key]?.reason ?? '' } },
                        }))
                      }
                    >
                      {(['default', 'on', 'off'] as const).map((option) => (
                        <div key={option} className="flex min-h-11 items-center gap-1.5 whitespace-nowrap sm:min-h-9">
                          <RadioGroupItem id={`${groupId}-${option}`} value={option} />
                          <Label htmlFor={`${groupId}-${option}`} className="font-normal">
                            {option === 'default' ? t.licence.overrideDefault : option === 'on' ? t.licence.overrideOn : t.licence.overrideOff}
                          </Label>
                        </div>
                      ))}
                    </RadioGroup>
                  </div>
                  {mode !== 'default' ? (
                    <div className="space-y-1">
                      <Label htmlFor={`${groupId}-reason`} className="text-xs">
                        {t.licence.overrideReason}
                      </Label>
                      <Input
                        id={`${groupId}-reason`}
                        className="h-10"
                        value={draft.overrides[entry.key]?.reason ?? ''}
                        aria-invalid={reasonError ? true : undefined}
                        aria-describedby={reasonError ? `${groupId}-reason-error` : undefined}
                        data-testid={`licence-override-reason-${entry.key}`}
                        onChange={(event) =>
                          setDraft((current) => ({
                            ...current,
                            overrides: { ...current.overrides, [entry.key]: { mode, reason: event.target.value } },
                          }))
                        }
                      />
                      <InlineFieldError id={`${groupId}-reason-error`} error={reasonError} t={t} />
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </fieldset>

        {serverErrors.length > 0 ? (
          <ul role="alert" className="space-y-1 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-200">
            {serverErrors.map((entry) => (
              <li key={entry}>{entry}</li>
            ))}
          </ul>
        ) : null}

        <Button ref={saveButtonRef} type="submit" className="h-11 rounded-full px-4" disabled={busy} data-testid="licence-save">
          {busy && !preview ? <Loader2 className="size-4 animate-spin" /> : null}
          {t.licence.save}
        </Button>
      </form>

      <Dialog
        open={preview !== null}
        onOpenChange={(open) => {
          if (!open && !busy) setPreview(null);
        }}
      >
        <DialogContent
          data-testid="licence-confirm-dialog"
          onCloseAutoFocus={(event) => {
            if (saveButtonRef.current?.isConnected) {
              event.preventDefault();
              saveButtonRef.current.focus();
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>{t.licence.confirmTitle}</DialogTitle>
            <DialogDescription>{t.licence.confirmDescription}</DialogDescription>
          </DialogHeader>
          {diff ? (
            <div className="max-h-[60vh] space-y-4 overflow-y-auto text-sm">
              {diff.gained.length === 0 && diff.lost.length === 0 ? <p>{t.licence.noModuleChange}</p> : null}
              {diff.gained.length > 0 ? (
                <section data-testid="licence-diff-gained">
                  <h3 className="font-medium">{t.licence.gained}</h3>
                  <ul className="mt-1 flex flex-wrap gap-1.5">
                    {diff.gained.map((key) => (
                      <li key={key} className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-100">
                        + {name(key)}
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}
              {diff.lost.length > 0 ? (
                <section data-testid="licence-diff-lost">
                  <h3 className="font-medium">{t.licence.lost}</h3>
                  <ul className="mt-1 flex flex-wrap gap-1.5">
                    {diff.lost.map((key) => (
                      <li key={key} className="rounded-full border border-red-200 bg-red-50 px-2.5 py-0.5 text-xs text-red-900 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-100">
                        − {name(key)}
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}
              {diff.limits.maxUsers.from !== diff.limits.maxUsers.to || diff.limits.storageGb.from !== diff.limits.storageGb.to || diff.status.from !== diff.status.to ? (
                <section data-testid="licence-diff-limits">
                  <h3 className="font-medium">{t.licence.limitChanges}</h3>
                  <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
                    {diff.limits.maxUsers.from !== diff.limits.maxUsers.to ? (
                      <>
                        <dt className="text-muted-foreground">{t.licence.maxUsers}</dt>
                        <dd>
                          {limitText(diff.limits.maxUsers.from)} → {limitText(diff.limits.maxUsers.to)}
                        </dd>
                      </>
                    ) : null}
                    {diff.limits.storageGb.from !== diff.limits.storageGb.to ? (
                      <>
                        <dt className="text-muted-foreground">{t.licence.storageGb}</dt>
                        <dd>
                          {limitText(diff.limits.storageGb.from)} → {limitText(diff.limits.storageGb.to)}
                        </dd>
                      </>
                    ) : null}
                    {diff.status.from !== diff.status.to ? (
                      <>
                        <dt className="text-muted-foreground">{t.licence.statusChange}</dt>
                        <dd>
                          {diff.status.from ? t.statuses[diff.status.from as keyof CommercialMessages['statuses']] ?? diff.status.from : '—'} →{' '}
                          {diff.status.to ? t.statuses[diff.status.to as keyof CommercialMessages['statuses']] ?? diff.status.to : '—'}
                        </dd>
                      </>
                    ) : null}
                  </dl>
                </section>
              ) : null}
            </div>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" className="h-11" disabled={busy} onClick={() => setPreview(null)}>
              {t.common.cancel}
            </Button>
            <Button type="button" className="h-11" disabled={busy} onClick={() => void confirm()} data-testid="licence-confirm">
              {busy ? <Loader2 className="size-4 animate-spin" /> : null}
              {t.licence.confirm}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** M09/F4: read-only "Effective modules" (resolved entitlements with reason chips), replaces the old toggle card. */
export function EffectiveModulesCard({ detail, modules, locale, t }: { detail: SubscriptionDetail | null; modules: AdminModule[]; locale: UiLocale; t: CommercialMessages }) {
  const entries = Object.entries(detail?.entitlements?.modules ?? {});
  const order = new Map(modules.map((entry, index) => [entry.key, index]));
  entries.sort(([a], [b]) => (order.get(a) ?? 999) - (order.get(b) ?? 999) || a.localeCompare(b));
  return (
    <Card className={cardClass} data-testid="effective-modules">
      <CardHeader>
        <CardTitle className="font-heading text-xl">{t.effective.title}</CardTitle>
        <CardDescription>{t.effective.description}</CardDescription>
      </CardHeader>
      <CardContent>
        {entries.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t.effective.empty}</p>
        ) : (
          <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {entries.map(([key, entry]) => (
              <li
                key={key}
                data-testid={`effective-module-${key}`}
                data-entitled={entry.entitled ? 'true' : 'false'}
                className="flex min-w-0 items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-slate-50/70 px-3 py-2 dark:border-slate-800/70 dark:bg-slate-900/30"
              >
                <span className="flex min-w-0 items-center gap-2 text-sm font-medium">
                  <span className={`size-2 shrink-0 rounded-full ${entry.entitled ? 'bg-emerald-500' : 'bg-slate-400'}`} aria-hidden="true" />
                  <span className="truncate">{moduleLabel(key, modules, locale)}</span>
                </span>
                <span className="flex shrink-0 flex-wrap justify-end gap-1">
                  <Badge variant={entry.entitled ? 'secondary' : 'outline'} className="rounded-full">
                    {entry.entitled ? t.effective.entitled : t.effective.notEntitled}
                  </Badge>
                  <Badge variant="outline" className="rounded-full">
                    {t.reasons[entry.reason as keyof CommercialMessages['reasons']] ?? entry.reason}
                  </Badge>
                  {entry.hidden ? (
                    <Badge variant="outline" className="rounded-full">
                      {t.effective.hidden}
                    </Badge>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
