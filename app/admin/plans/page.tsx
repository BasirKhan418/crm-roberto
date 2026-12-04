'use client';

/**
 * M09/F3: Super Admin plans (/admin/plans): plan cards (prices, limits, included modules, companies using it) with
 * Edit / Duplicate / Deactivate, and "New plan". API: GET/POST /api/admin/plans, PATCH/DELETE /api/admin/plans/[key].
 */
import { useRef, useState } from 'react';
import { Copy, Pencil, Plus, PowerOff, RefreshCw, Star } from 'lucide-react';
import { toast } from 'sonner';

import { PlanEditorSheet, type PlanEditorMode } from '@/components/admin/commercial/PlanEditorSheet';
import { commercialMessages } from '@/components/admin/commercial/messages';
import { useLocale } from '@/components/providers/locale-provider';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import EmptyState from '@/components/ui/EmptyState';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Skeleton } from '@/components/ui/skeleton';
import { AdminRequestError, sendAdminJson, useAdminModules, useAdminPlans, type AdminPlan } from '@/hooks/useAdminCommercial';
import { resolveTranslatedText } from '@/lib/i18n/messages';
import { formatEuroCents, moduleLabel } from '@/lib/modules/admin-commercial-ui';

export default function AdminPlansPage() {
  const { locale } = useLocale();
  const t = commercialMessages[locale];
  const { plans, isLoading, error, mutate } = useAdminPlans();
  const { modules } = useAdminModules();
  const [mode, setMode] = useState<PlanEditorMode | null>(null);
  const [deactivating, setDeactivating] = useState<AdminPlan | null>(null);
  const [busy, setBusy] = useState(false);
  const deactivateOpener = useRef<HTMLElement | null>(null);

  async function deactivate(plan: AdminPlan) {
    setBusy(true);
    try {
      await sendAdminJson(`/api/admin/plans/${plan.key}`, 'DELETE');
      toast.success(t.plans.deactivated);
      await mutate();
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
      setBusy(false);
      setDeactivating(null);
    }
  }

  const price = (cents: number | null, suffix: string) => (cents === null ? t.common.noPrice : `${formatEuroCents(cents, locale)} ${suffix}`);

  return (
    <div className="space-y-4">
      <AlertDialog
        open={deactivating !== null}
        onOpenChange={(open) => {
          if (!open) setDeactivating(null);
        }}
      >
        <AlertDialogContent
          onCloseAutoFocus={(event) => {
            const opener = deactivateOpener.current;
            if (opener?.isConnected) {
              event.preventDefault();
              opener.focus();
            }
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>{t.plans.deactivateTitle}</AlertDialogTitle>
            <AlertDialogDescription>
              {deactivating ? `${deactivating.name[locale] || deactivating.key}: ` : ''}
              {t.plans.deactivateDescription}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t.common.cancel}</AlertDialogCancel>
            <AlertDialogAction disabled={busy} onClick={() => deactivating && void deactivate(deactivating)} data-testid="admin-plan-deactivate-confirm">
              {t.plans.deactivate}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Card className="rounded-2xl border-slate-200/80 bg-white shadow-sm dark:border-slate-800/70 dark:bg-slate-950/40">
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <CardTitle className="font-heading text-xl">
              <h2>{t.plans.title}</h2>
            </CardTitle>
            <CardDescription>{t.plans.description}</CardDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" className="h-10 rounded-full" onClick={() => void mutate()} disabled={isLoading}>
              <RefreshCw className={`size-4 ${isLoading ? 'animate-spin' : ''}`} />
              {t.common.refresh}
            </Button>
            <Button type="button" className="h-10 rounded-full" onClick={() => setMode({ kind: 'create' })} data-testid="admin-plan-new">
              <Plus className="size-4" />
              {t.plans.newPlan}
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {isLoading && plans.length === 0 ? (
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3" role="status" aria-label={t.common.loading}>
              <Skeleton className="h-48 rounded-xl" />
              <Skeleton className="h-48 rounded-xl" />
              <Skeleton className="h-48 rounded-xl" />
            </div>
          ) : error ? (
            <div className="space-y-3">
              <ErrorMessage message={error.message || t.common.loadError} />
              <Button type="button" variant="outline" className="h-10" onClick={() => void mutate()}>
                {t.common.retry}
              </Button>
            </div>
          ) : plans.length === 0 ? (
            <EmptyState message={t.plans.empty} actionLabel={t.plans.newPlan} onAction={() => setMode({ kind: 'create' })} />
          ) : (
            <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {plans.map((plan) => (
                <li
                  key={plan.key}
                  data-testid={`admin-plan-card-${plan.key}`}
                  className={`flex flex-col gap-3 rounded-2xl border p-4 ${plan.highlight ? 'border-blue-300 bg-blue-50/40 dark:border-blue-800 dark:bg-blue-950/20' : 'border-slate-200 dark:border-slate-800'}`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="font-heading text-lg font-semibold">{plan.name[locale] || plan.key}</h3>
                      <p className="font-mono text-xs text-slate-700 dark:text-slate-300">{plan.key}</p>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {plan.highlight ? (
                        <Badge variant="secondary" className="rounded-full">
                          <Star className="size-3" aria-hidden="true" />
                          {t.plans.highlighted}
                        </Badge>
                      ) : null}
                      {!plan.isActive ? (
                        <Badge variant="outline" className="rounded-full">
                          {t.plans.inactive}
                        </Badge>
                      ) : null}
                      <Badge variant="outline" className="rounded-full">
                        {t.visibilities[plan.visibility]}
                      </Badge>
                    </div>
                  </div>
                  <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
                    <dt className="text-muted-foreground">{t.modules.monthly}</dt>
                    <dd className="tabular-nums">{price(plan.prices.monthlyCents, t.common.perMonth)}</dd>
                    <dt className="text-muted-foreground">{t.modules.yearly}</dt>
                    <dd className="tabular-nums">{price(plan.prices.yearlyCents, t.common.perYear)}</dd>
                    <dt className="text-muted-foreground">{t.plans.maxUsers}</dt>
                    <dd>{plan.limits.maxUsers === null ? t.common.unlimited : `${plan.limits.maxUsers} ${t.plans.users}`}</dd>
                    <dt className="text-muted-foreground">{t.plans.storageGb}</dt>
                    <dd>{plan.limits.storageGb === null ? t.common.unlimited : `${plan.limits.storageGb} ${t.plans.storage}`}</dd>
                    <dt className="text-muted-foreground">{t.plans.trialDays}</dt>
                    <dd>{plan.trialDays}</dd>
                  </dl>
                  <ul className="flex flex-wrap gap-1.5" aria-label={t.plans.modules}>
                    {plan.includedModuleKeys.length === 0 ? (
                      <li className="text-xs text-muted-foreground">{t.common.none}</li>
                    ) : (
                      plan.includedModuleKeys.map((key) => (
                        <li key={key} className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">
                          {moduleLabel(key, modules, locale)}
                        </li>
                      ))
                    )}
                  </ul>
                  <p className="text-sm text-slate-700 dark:text-slate-300">{t.plans.companiesUsing(plan.companiesUsing)}</p>
                  <div className="mt-auto flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-10 rounded-full"
                      aria-label={`${t.common.edit} ${plan.name[locale] || plan.key}`}
                      data-testid={`admin-plan-edit-${plan.key}`}
                      onClick={() => setMode({ kind: 'edit', plan })}
                    >
                      <Pencil className="size-4" />
                      {t.common.edit}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-10 rounded-full"
                      aria-label={`${t.plans.duplicate} ${plan.name[locale] || plan.key}`}
                      data-testid={`admin-plan-duplicate-${plan.key}`}
                      onClick={() => setMode({ kind: 'duplicate', plan })}
                    >
                      <Copy className="size-4" />
                      {t.plans.duplicate}
                    </Button>
                    {plan.isActive ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-10 rounded-full"
                        aria-label={`${t.plans.deactivate} ${plan.name[locale] || plan.key}`}
                        data-testid={`admin-plan-deactivate-${plan.key}`}
                        onClick={(event) => {
                          deactivateOpener.current = event.currentTarget;
                          setDeactivating(plan);
                        }}
                      >
                        <PowerOff className="size-4" />
                        {t.plans.deactivate}
                      </Button>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <PlanEditorSheet
        mode={mode}
        modules={modules}
        onClose={() => setMode(null)}
        onSaved={() => {
          setMode(null);
          void mutate();
        }}
        locale={locale}
        t={t}
      />
    </div>
  );
}
