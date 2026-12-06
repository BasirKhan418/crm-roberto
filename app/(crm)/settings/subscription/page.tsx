'use client';

/**
 * Settings → Subscription: the free trial (days left or ended, usage against the trial limits, features not available
 * during the trial), the current plan, and the public plans. "Choose this plan" sends a subscription request to the
 * Super Admins (until online subscription, M11): the workspace and its data stay exactly as they are.
 */
import { useState } from 'react';
import useSWR from 'swr';
import { toast } from 'sonner';
import { CheckIcon, LockIcon, SparklesIcon } from 'lucide-react';

import { useLocale } from '@/components/providers/locale-provider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { useAuthMe } from '@/hooks/useAuthMe';
import { resolveTranslatedText, translate } from '@/lib/i18n/messages';
import { normalizeRole } from '@/lib/permissions';
import { cn } from '@/lib/utils';

type Quota = { metric: string; used: number; limit: number | null };
type Plan = {
  key: string;
  name: { en: string; fr: string };
  description: { en: string; fr: string };
  monthlyCents: number | null;
  yearlyCents: number | null;
  currency: string;
  includedModuleKeys: string[];
  maxUsers: number | null;
  storageGb: number | null;
  highlight: boolean;
};
type TrialResponse = {
  success: boolean;
  trial: {
    phase: 'none' | 'active' | 'expired' | 'converted';
    startedAt: string | null;
    endsAt: string | null;
    daysLeft: number;
    retentionEndsAt: string | null;
    quotas: Quota[];
    restrictions: { onlinePayments: boolean; sms: boolean };
  };
  plans: Plan[];
  current: { planKey: string | null; status: string | null };
  lastRequest: { planKey: string | null; requestedAt: string } | null;
};

async function fetchJson(url: string): Promise<TrialResponse> {
  const response = await fetch(url, { cache: 'no-store' });
  const body = (await response.json().catch(() => ({}))) as TrialResponse & { message?: string };
  if (!response.ok || !body.success) throw new Error(body.message || 'load failed');
  return body;
}

function formatDate(value: string | null | undefined, locale: 'en' | 'fr'): string {
  if (!value) return '';
  return new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { day: '2-digit', month: 'long', year: 'numeric' }).format(new Date(value));
}

function formatMoney(cents: number, currency: string, locale: 'en' | 'fr'): string {
  return new Intl.NumberFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { style: 'currency', currency: currency || 'EUR', maximumFractionDigits: cents % 100 === 0 ? 0 : 2 }).format(cents / 100);
}

export default function SettingsSubscriptionPage() {
  const { locale } = useLocale();
  const t = (key: string, params?: Record<string, string | number>) => translate(locale, `subscriptionPage.${key}`, params);
  const { user } = useAuthMe();
  const role = normalizeRole(user?.role);
  const isAdministrator = role === 'administrator' || role === 'super_admin';
  const { data, error, isLoading, mutate } = useSWR('/api/trial', fetchJson);
  const [cycle, setCycle] = useState<'monthly' | 'yearly'>('monthly');
  const [chosen, setChosen] = useState<Plan | null>(null);
  const [phone, setPhone] = useState('');
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);

  async function sendRequest() {
    if (!chosen) return;
    setSending(true);
    try {
      const response = await fetch('/api/settings/subscription-request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ planKey: chosen.key, billingCycle: cycle, phone: phone || null, message: message || null }),
      });
      const body = (await response.json().catch(() => ({}))) as { success?: boolean; message?: string };
      if (!response.ok || !body.success) {
        toast.error(resolveTranslatedText(locale, body.message, t('errors.loadFailed')));
        return;
      }
      toast.success(resolveTranslatedText(locale, body.message, t('requestSent')));
      setChosen(null);
      setMessage('');
      await mutate();
    } finally {
      setSending(false);
    }
  }

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  if (error || !data) {
    return <p className="text-sm text-destructive">{t('errors.loadFailed')}</p>;
  }

  const { trial, plans, current, lastRequest } = data;
  const currentPlan = plans.find((plan) => plan.key === current.planKey);
  const lastPlan = lastRequest ? plans.find((plan) => plan.key === lastRequest.planKey) : null;

  return (
    <div className="space-y-8" data-testid="settings-subscription-page">
      <div className="space-y-1">
        <h2 className="text-xl font-semibold tracking-tight">{t('title')}</h2>
        <p className="text-sm text-muted-foreground">{t('subtitle')}</p>
      </div>

      <Card data-testid="subscription-trial-card" className={cn(trial.phase === 'expired' && 'border-red-300')}>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            {trial.phase === 'expired' ? <LockIcon className="size-4 text-red-600" /> : <SparklesIcon className="size-4 text-sky-600" />}
            {t('trialTitle')}
            {trial.phase !== 'none' ? (
              <Badge variant={trial.phase === 'expired' ? 'destructive' : 'secondary'} className="ml-1">
                {t(`phase.${trial.phase}`)}
              </Badge>
            ) : null}
          </CardTitle>
          <CardDescription>
            {trial.phase === 'active'
              ? t('trialActive', { days: trial.daysLeft, date: formatDate(trial.endsAt, locale) })
              : trial.phase === 'expired'
                ? t('trialExpired', { date: formatDate(trial.endsAt, locale) })
                : trial.phase === 'converted'
                  ? t('trialConverted')
                  : t('noTrial')}
            {trial.phase === 'expired' && trial.retentionEndsAt ? ` ${t('retentionUntil', { date: formatDate(trial.retentionEndsAt, locale) })}` : ''}
          </CardDescription>
        </CardHeader>
        {trial.phase === 'active' || trial.phase === 'expired' ? (
          <CardContent className="space-y-6">
            <div>
              <p className="mb-3 text-sm font-medium">{t('usageTitle')}</p>
              <div className="grid gap-3 sm:grid-cols-2">
                {trial.quotas.map((quota) => {
                  const ratio = quota.limit ? Math.min(1, quota.used / Math.max(1, quota.limit)) : 0;
                  return (
                    <div key={quota.metric} className="space-y-1" data-testid={`trial-quota-${quota.metric}`}>
                      <div className="flex items-center justify-between text-xs">
                        <span>{translate(locale, `trial.metrics.${quota.metric}`)}</span>
                        <span className="tabular-nums text-muted-foreground">{quota.limit === null ? `${quota.used} / ${t('unlimited')}` : `${quota.used} / ${quota.limit}`}</span>
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                        <div className={cn('h-full rounded-full', ratio >= 1 ? 'bg-red-500' : ratio >= 0.8 ? 'bg-amber-500' : 'bg-sky-500')} style={{ width: `${quota.limit === null ? 0 : Math.round(ratio * 100)}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
            {trial.restrictions.onlinePayments || trial.restrictions.sms ? (
              <div>
                <p className="mb-2 text-sm font-medium">{t('restrictionsTitle')}</p>
                <ul className="flex flex-wrap gap-2 text-xs">
                  {trial.restrictions.onlinePayments ? <li className="rounded-full border px-2.5 py-1">{t('restrictionOnlinePayments')}</li> : null}
                  {trial.restrictions.sms ? <li className="rounded-full border px-2.5 py-1">{t('restrictionSms')}</li> : null}
                </ul>
              </div>
            ) : null}
            <p className="rounded-lg bg-muted/60 p-3 text-xs text-muted-foreground">{t('testDocuments')}</p>
          </CardContent>
        ) : null}
      </Card>

      {currentPlan && trial.phase !== 'active' && trial.phase !== 'expired' ? (
        <p className="text-sm">
          {t('currentPlan')}: <span className="font-semibold">{currentPlan.name[locale]}</span>
        </p>
      ) : null}

      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-base font-semibold">{t('plansTitle')}</h3>
          <div className="inline-flex rounded-lg border p-0.5 text-sm" role="group">
            {(['monthly', 'yearly'] as const).map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => setCycle(value)}
                className={cn('rounded-md px-3 py-1.5', cycle === value ? 'bg-primary text-primary-foreground' : 'text-muted-foreground')}
              >
                {t(value)}
              </button>
            ))}
          </div>
        </div>
        {lastRequest ? (
          <p className="text-sm text-muted-foreground" data-testid="subscription-last-request">
            {t('lastRequest', { date: formatDate(lastRequest.requestedAt, locale), plan: lastPlan?.name[locale] ?? lastRequest.planKey ?? '' })}
          </p>
        ) : null}
        {!isAdministrator ? <p className="text-sm text-muted-foreground">{t('adminOnlyHint')}</p> : null}
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {plans.map((plan) => {
            const cents = cycle === 'yearly' ? plan.yearlyCents : plan.monthlyCents;
            const isCurrent = plan.key === current.planKey;
            return (
              <Card key={plan.key} data-testid={`subscription-plan-${plan.key}`} className={cn('flex flex-col', plan.highlight && 'border-primary shadow-md')}>
                <CardHeader>
                  <CardTitle className="flex items-center justify-between text-base">
                    {plan.name[locale]}
                    {isCurrent ? <Badge variant="secondary">{t('currentPlan')}</Badge> : null}
                  </CardTitle>
                  <CardDescription>{plan.description[locale]}</CardDescription>
                </CardHeader>
                <CardContent className="flex flex-1 flex-col gap-4">
                  <p className="text-2xl font-semibold">
                    {cents !== null ? (
                      <>
                        {formatMoney(cents, plan.currency, locale)} <span className="text-sm font-normal text-muted-foreground">{cycle === 'yearly' ? t('perYear') : t('perMonth')}</span>
                      </>
                    ) : (
                      <span className="text-base font-normal text-muted-foreground">{t('priceOnRequest')}</span>
                    )}
                  </p>
                  <ul className="space-y-1.5 text-sm">
                    <li className="flex items-center gap-2"><CheckIcon className="size-4 text-emerald-600" />{plan.maxUsers ? t('users', { count: plan.maxUsers }) : t('usersUnlimited')}</li>
                    {plan.storageGb ? <li className="flex items-center gap-2"><CheckIcon className="size-4 text-emerald-600" />{t('storage', { count: plan.storageGb })}</li> : null}
                    <li className="flex items-center gap-2"><CheckIcon className="size-4 text-emerald-600" />{t('modulesIncluded', { count: plan.includedModuleKeys.length })}</li>
                  </ul>
                  <Button className="mt-auto" disabled={!isAdministrator || (isCurrent && trial.phase !== 'active' && trial.phase !== 'expired')} onClick={() => setChosen(plan)} data-testid={`subscription-choose-${plan.key}`}>
                    {t('choose')}
                  </Button>
                </CardContent>
              </Card>
            );
          })}
        </div>
      </section>

      <Dialog open={Boolean(chosen)} onOpenChange={(open) => (open ? null : setChosen(null))}>
        <DialogContent className="sm:max-w-lg" data-testid="subscription-request-dialog">
          <DialogHeader>
            <DialogTitle>{t('requestTitle', { plan: chosen?.name[locale] ?? '' })}</DialogTitle>
            <DialogDescription>{t('requestBody')}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label>{t('billingCycle')}</Label>
              <div className="inline-flex rounded-lg border p-0.5 text-sm">
                {(['monthly', 'yearly'] as const).map((value) => (
                  <button key={value} type="button" onClick={() => setCycle(value)} className={cn('rounded-md px-3 py-1.5', cycle === value ? 'bg-primary text-primary-foreground' : 'text-muted-foreground')}>
                    {t(value)}
                  </button>
                ))}
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="subscription-phone">{t('phone')}</Label>
              <Input id="subscription-phone" value={phone} maxLength={40} onChange={(event) => setPhone(event.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="subscription-message">{t('message')}</Label>
              <Textarea id="subscription-message" value={message} maxLength={2000} rows={4} onChange={(event) => setMessage(event.target.value)} />
            </div>
          </div>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="ghost" onClick={() => setChosen(null)}>{t('cancel')}</Button>
            <Button onClick={() => void sendRequest()} disabled={sending} data-testid="subscription-request-send">{t('send')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
