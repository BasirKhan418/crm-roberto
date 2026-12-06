'use client';

/**
 * Super Admin → Companies → "Create company": creates a workspace, invites its owner (email with a link to set a
 * password; the link is also shown here) and starts it on the free trial or on a plan, with an optional industry
 * template. API: POST /api/admin/companies/provision.
 */
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ArrowUpRight, Building2, Copy, Loader2 } from 'lucide-react';
import { toast } from 'sonner';

import { platformMessages } from '@/components/admin/platform/messages';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { AdminRequestError, sendAdminJson, useAdminPlans, useAdminTemplates } from '@/hooks/useAdminCommercial';
import { resolveTranslatedText } from '@/lib/i18n/messages';
import { TRIAL_PLAN_KEY } from '@/lib/trial/config';

type Created = { companyId: string; invitationUrl: string; invitationEmailSent: boolean };
const NO_INDUSTRY = '__none__';

const emptyForm = {
  companyName: '',
  ownerName: '',
  ownerEmail: '',
  locale: 'fr' as 'en' | 'fr',
  industryKey: NO_INDUSTRY,
  start: 'trial' as 'trial' | 'plan',
  planKey: '',
  billingCycle: 'monthly' as 'monthly' | 'yearly' | 'custom',
  sendInvitation: true,
};

export function ProvisionCompanyDialog({ onCreated }: { onCreated?: () => void }) {
  const { locale } = useLocale();
  const t = platformMessages[locale];
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<Created | null>(null);
  const [emailConflict, setEmailConflict] = useState(false);
  const { plans } = useAdminPlans();
  const { templates } = useAdminTemplates(open);
  const planOptions = plans.filter((plan) => plan.isActive && plan.key !== TRIAL_PLAN_KEY);
  const templateOptions = templates.filter((template) => template.isPublished);

  function update<K extends keyof typeof emptyForm>(key: K, value: (typeof emptyForm)[K]) {
    setForm((current) => ({ ...current, [key]: value }));
    if (key === 'ownerEmail') setEmailConflict(false);
  }

  // /admin/companies?create=1&email=… (from Accounts → "Create a company with this email") opens the dialog prefilled.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get('create') !== '1') return;
    const email = url.searchParams.get('email') ?? '';
    url.searchParams.delete('create');
    url.searchParams.delete('email');
    window.history.replaceState(null, '', url);
    const timer = window.setTimeout(() => {
      setForm((current) => ({ ...current, ownerEmail: email }));
      setOpen(true);
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  function reset(nextOpen: boolean) {
    setOpen(nextOpen);
    if (!nextOpen) {
      setForm(emptyForm);
      setErrors({});
      setCreated(null);
      setEmailConflict(false);
    }
  }

  async function submit() {
    const fieldErrors: Record<string, string> = {};
    if (!form.companyName.trim()) fieldErrors.companyName = t.provision.required;
    if (!form.ownerName.trim()) fieldErrors.ownerName = t.provision.required;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.ownerEmail.trim())) fieldErrors.ownerEmail = t.provision.required;
    if (form.start === 'plan' && !form.planKey) fieldErrors.planKey = t.provision.required;
    setErrors(fieldErrors);
    if (Object.keys(fieldErrors).length > 0) return;

    setBusy(true);
    try {
      const result = await sendAdminJson<{ success: boolean; item: Created }>('/api/admin/companies/provision', 'POST', {
        companyName: form.companyName.trim(),
        ownerName: form.ownerName.trim(),
        ownerEmail: form.ownerEmail.trim(),
        locale: form.locale,
        industryKey: form.industryKey === NO_INDUSTRY ? null : form.industryKey,
        start: form.start === 'trial' ? { kind: 'trial' } : { kind: 'plan', planKey: form.planKey, billingCycle: form.billingCycle },
        sendInvitation: form.sendInvitation,
      });
      setCreated(result.item);
      toast.success(t.provision.created);
      onCreated?.();
    } catch (requestError) {
      const message = resolveTranslatedText(locale, requestError instanceof Error ? requestError.message : undefined, t.common.saveError);
      if (requestError instanceof AdminRequestError) {
        if (requestError.status === 409) setEmailConflict(true);
        const mapped: Record<string, string> = {};
        for (const [field, messages] of Object.entries(requestError.fieldErrors)) {
          const key = field.startsWith('start.') ? field.slice('start.'.length) : field;
          mapped[key] = resolveTranslatedText(locale, messages[0], message);
        }
        setErrors(mapped);
      }
      toast.error(message);
    } finally {
      setBusy(false);
    }
  }

  const fieldError = (key: string) => (errors[key] ? <p className="text-xs text-destructive">{errors[key]}</p> : null);

  return (
    <>
      <Button type="button" className="h-11 rounded-xl px-4" onClick={() => setOpen(true)} data-testid="admin-company-provision-open">
        <Building2 className="size-4" />
        {t.provision.open}
      </Button>
      <Dialog open={open} onOpenChange={reset}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t.provision.title}</DialogTitle>
            <DialogDescription>{t.provision.description}</DialogDescription>
          </DialogHeader>

          {created ? (
            <div className="space-y-3 text-sm">
              <p className="font-medium text-emerald-700 dark:text-emerald-400">{t.provision.created}</p>
              <p className="text-muted-foreground">{t.provision.invitationLink}</p>
              <div className="flex items-center gap-2">
                <Input readOnly value={created.invitationUrl} className="font-mono text-xs" onFocus={(event) => event.currentTarget.select()} />
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  aria-label={t.common.copy}
                  onClick={() => {
                    void navigator.clipboard?.writeText(created.invitationUrl).then(() => toast.success(t.common.copied));
                  }}
                >
                  <Copy className="size-4" />
                </Button>
              </div>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => reset(false)}>
                  {t.common.close}
                </Button>
                <Button asChild>
                  <Link href={`/admin/companies/${created.companyId}`}>
                    <ArrowUpRight className="size-4" />
                    {t.provision.openCompany}
                  </Link>
                </Button>
              </DialogFooter>
            </div>
          ) : (
            <form
              className="space-y-4"
              onSubmit={(event) => {
                event.preventDefault();
                void submit();
              }}
            >
              <div className="space-y-1.5">
                <Label htmlFor="provision-company-name">{t.provision.companyName}</Label>
                <Input id="provision-company-name" value={form.companyName} maxLength={140} onChange={(event) => update('companyName', event.target.value)} aria-invalid={Boolean(errors.companyName)} />
                {fieldError('companyName')}
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="provision-owner-name">{t.provision.ownerName}</Label>
                  <Input id="provision-owner-name" value={form.ownerName} maxLength={140} onChange={(event) => update('ownerName', event.target.value)} aria-invalid={Boolean(errors.ownerName)} />
                  {fieldError('ownerName')}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="provision-owner-email">{t.provision.ownerEmail}</Label>
                  <Input id="provision-owner-email" type="email" value={form.ownerEmail} maxLength={200} onChange={(event) => update('ownerEmail', event.target.value)} aria-invalid={Boolean(errors.ownerEmail)} />
                  {fieldError('ownerEmail')}
                  {emailConflict ? (
                    <Link href={`/admin/accounts?q=${encodeURIComponent(form.ownerEmail.trim())}`} className="inline-flex text-xs font-medium text-blue-700 hover:underline dark:text-blue-300" data-testid="admin-company-provision-find-account">
                      {locale === 'fr' ? 'Retrouver ce compte dans Comptes →' : 'Find this account in Accounts →'}
                    </Link>
                  ) : null}
                </div>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="provision-locale">{t.provision.locale}</Label>
                  <Select value={form.locale} onValueChange={(value) => update('locale', value as 'en' | 'fr')}>
                    <SelectTrigger id="provision-locale" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="fr">Français</SelectItem>
                      <SelectItem value="en">English</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="provision-industry">{t.provision.industry}</Label>
                  <Select value={form.industryKey} onValueChange={(value) => update('industryKey', value)}>
                    <SelectTrigger id="provision-industry" className="w-full" aria-invalid={Boolean(errors.industryKey)}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NO_INDUSTRY}>{t.provision.noIndustry}</SelectItem>
                      {templateOptions.map((template) => (
                        <SelectItem key={template.key} value={template.key}>
                          {template.name[locale] || template.name.en || template.key}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {fieldError('industryKey')}
                </div>
              </div>
              <fieldset className="space-y-2">
                <legend className="mb-1 text-sm font-medium">{t.provision.start}</legend>
                <RadioGroup value={form.start} onValueChange={(value) => update('start', value as 'trial' | 'plan')}>
                  <div className="flex items-center gap-2">
                    <RadioGroupItem id="provision-start-trial" value="trial" />
                    <Label htmlFor="provision-start-trial" className="font-normal">
                      {t.provision.startTrial}
                    </Label>
                  </div>
                  <div className="flex items-center gap-2">
                    <RadioGroupItem id="provision-start-plan" value="plan" />
                    <Label htmlFor="provision-start-plan" className="font-normal">
                      {t.provision.startPlan}
                    </Label>
                  </div>
                </RadioGroup>
              </fieldset>
              {form.start === 'plan' ? (
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="provision-plan">{t.provision.plan}</Label>
                    <Select value={form.planKey} onValueChange={(value) => update('planKey', value)}>
                      <SelectTrigger id="provision-plan" className="w-full" aria-invalid={Boolean(errors.planKey)}>
                        <SelectValue placeholder={t.provision.plan} />
                      </SelectTrigger>
                      <SelectContent>
                        {planOptions.map((plan) => (
                          <SelectItem key={plan.key} value={plan.key}>
                            {plan.name[locale] || plan.name.en || plan.key}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {fieldError('planKey')}
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="provision-cycle">{t.provision.billingCycle}</Label>
                    <Select value={form.billingCycle} onValueChange={(value) => update('billingCycle', value as typeof form.billingCycle)}>
                      <SelectTrigger id="provision-cycle" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {(['monthly', 'yearly', 'custom'] as const).map((cycle) => (
                          <SelectItem key={cycle} value={cycle}>
                            {t.provision.cycles[cycle]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              ) : null}
              <div className="flex items-center gap-2">
                <Checkbox id="provision-send-invitation" checked={form.sendInvitation} onCheckedChange={(value) => update('sendInvitation', value === true)} />
                <Label htmlFor="provision-send-invitation" className="font-normal">
                  {t.provision.sendInvitation}
                </Label>
              </div>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => reset(false)} disabled={busy}>
                  {t.common.cancel}
                </Button>
                <Button type="submit" disabled={busy} data-testid="admin-company-provision-submit">
                  {busy ? <Loader2 className="size-4 animate-spin" /> : null}
                  {busy ? t.provision.creating : t.provision.create}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
