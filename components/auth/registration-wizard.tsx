'use client';

/**
 * /signup without an invitation: self-service registration of a new company on the universal free trial.
 * Step 1 company (name, industry, country, VAT, phone) → step 2 account (name, email, password, terms) → step 3 the
 * 6-digit code emailed by POST /api/register. Automatic mode: the workspace is created and the owner lands on
 * /onboarding; approval mode: "registration received". Closed mode: the invitation-only notice.
 */
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, Building2, CheckCircle2, Eye, EyeOff, Loader2, MailCheck } from 'lucide-react';
import { toast } from 'sonner';

import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { resetAuthMeCache } from '@/hooks/useAuthMe';
import { resolveTranslatedText, translate } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';

type Industry = { key: string; name: { en: string; fr: string }; description: { en: string; fr: string }; icon: string };
type Options = { mode: 'automatic' | 'approval' | 'closed'; trialDays: number; industries: Industry[] };
type Step = 'company' | 'account' | 'verify' | 'pending';
type FieldErrors = Record<string, string>;

const inputClass =
  'h-11 bg-zinc-50 border-zinc-200 text-zinc-900 rounded-lg focus-visible:ring-2 focus-visible:ring-[#001e3c]/20 focus-visible:border-[#001e3c] transition-all placeholder:text-zinc-300';
const labelClass = 'text-xs font-semibold uppercase tracking-wider text-zinc-500';

export function RegistrationWizard({ onClosed }: { onClosed: () => void }) {
  const router = useRouter();
  const { locale } = useLocale();
  const t = (key: string, params?: Record<string, string | number>) => translate(locale, `registration.${key}`, params);
  const [options, setOptions] = useState<Options | null>(null);
  const [step, setStep] = useState<Step>('company');
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [showPassword, setShowPassword] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [resendAt, setResendAt] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [form, setForm] = useState({
    companyName: '',
    industryKey: '',
    country: 'Luxembourg',
    vatNumber: '',
    phone: '',
    ownerName: '',
    email: '',
    password: '',
    confirmPassword: '',
    acceptTerms: false,
  });

  useEffect(() => {
    let cancelled = false;
    fetch('/api/register/options', { cache: 'no-store' })
      .then((response) => response.json())
      .then((body: Options & { success?: boolean }) => {
        if (cancelled) return;
        if (body?.success === false) return setOptions({ mode: 'closed', trialDays: 14, industries: [] });
        setOptions({ mode: body.mode, trialDays: body.trialDays, industries: body.industries ?? [] });
        if (body.mode === 'closed') onClosed();
      })
      .catch(() => !cancelled && setOptions({ mode: 'automatic', trialDays: 14, industries: [] }));
    return () => {
      cancelled = true;
    };
  }, [onClosed]);

  useEffect(() => {
    if (step !== 'verify') return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [step]);

  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => {
    setForm((previous) => ({ ...previous, [key]: value }));
    setErrors((previous) => {
      if (!previous[key]) return previous;
      const next = { ...previous };
      delete next[key];
      return next;
    });
  };

  const resendSeconds = Math.max(0, Math.ceil((resendAt - now) / 1000));
  const industries = useMemo(() => options?.industries ?? [], [options]);

  function applyServerErrors(body: { message?: string; fieldErrors?: Record<string, string[]> }, fallbackKey: string) {
    const fields: FieldErrors = {};
    for (const [field, messages] of Object.entries(body.fieldErrors ?? {})) {
      if (messages?.[0]) fields[field] = resolveTranslatedText(locale, messages[0]);
    }
    setErrors(fields);
    if (fields.companyName || fields.industryKey || fields.country || fields.vatNumber || fields.phone) setStep('company');
    toast.error(resolveTranslatedText(locale, body.message, t(fallbackKey)));
  }

  function validateCompany(): boolean {
    const next: FieldErrors = {};
    if (!form.companyName.trim()) next.companyName = translate(locale, 'validation.companyNameRequired');
    setErrors(next);
    return Object.keys(next).length === 0;
  }

  function validateAccount(): boolean {
    const next: FieldErrors = {};
    if (!form.ownerName.trim()) next.ownerName = translate(locale, 'validation.nameRequired');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) next.email = translate(locale, 'validation.invalidEmailAddress');
    if (form.password.length < 8) next.password = translate(locale, 'validation.passwordMin8');
    if (form.password !== form.confirmPassword) next.confirmPassword = translate(locale, 'validation.passwordsDoNotMatch');
    if (!form.acceptTerms) next.acceptTerms = t('errors.acceptTerms');
    setErrors(next);
    return Object.keys(next).length === 0;
  }

  async function submitRegistration() {
    if (!validateAccount()) return;
    setBusy(true);
    try {
      const response = await fetch('/api/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          companyName: form.companyName,
          ownerName: form.ownerName,
          email: form.email,
          phone: form.phone || null,
          country: form.country || null,
          vatNumber: form.vatNumber || null,
          industryKey: form.industryKey || null,
          password: form.password,
          confirmPassword: form.confirmPassword,
          acceptTerms: true,
          locale,
        }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body.success) return applyServerErrors(body, 'failed');
      setToken(body.token);
      setResendAt(Date.now() + 60_000);
      setStep('verify');
    } catch {
      toast.error(t('failed'));
    } finally {
      setBusy(false);
    }
  }

  async function verify() {
    if (!token) return;
    if (!/^\d{6}$/.test(code.trim())) {
      setErrors({ code: t('errors.invalidCode') });
      return;
    }
    setBusy(true);
    try {
      const response = await fetch('/api/register/verify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, code: code.trim() }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body.success) {
        setErrors({ code: resolveTranslatedText(locale, body.message, t('errors.wrongCode')) });
        return;
      }
      if (body.status === 'pending_approval') {
        setStep('pending');
        return;
      }
      await resetAuthMeCache();
      toast.success(resolveTranslatedText(locale, body.message, t('created')));
      router.push(typeof body?.data?.redirectTo === 'string' ? body.data.redirectTo : '/onboarding');
    } catch {
      toast.error(t('failed'));
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    if (!token || resendSeconds > 0) return;
    setBusy(true);
    try {
      const response = await fetch('/api/register/resend', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body.success) {
        toast.error(resolveTranslatedText(locale, body.message, t('failed')));
        return;
      }
      setResendAt(Date.now() + 60_000);
      toast.success(t('codeResent'));
    } finally {
      setBusy(false);
    }
  }

  if (!options) {
    return (
      <div className="flex items-center gap-2 text-sm text-zinc-500">
        <Loader2 className="h-4 w-4 animate-spin" />
      </div>
    );
  }
  if (options.mode === 'closed') return null;

  const fieldError = (key: string) => (errors[key] ? <p className="text-xs font-medium text-red-600">{errors[key]}</p> : null);
  const steps: Step[] = ['company', 'account', 'verify'];

  if (step === 'pending') {
    return (
      <div className="space-y-4 rounded-2xl border border-emerald-200 bg-emerald-50 p-6 text-sm text-emerald-900" data-testid="registration-pending">
        <CheckCircle2 className="h-6 w-6" />
        <p className="text-base font-semibold">{t('pendingTitle')}</p>
        <p>{t('pendingApproval')}</p>
        <Link href="/login" className="font-semibold underline underline-offset-4">
          {t('login')}
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-6" data-testid="registration-wizard">
      <p className="text-sm text-muted-foreground">{t('subtitle', { days: options.trialDays })}</p>
      <ol className="flex items-center gap-2 text-xs font-medium">
        {steps.map((value, index) => (
          <li key={value} className={cn('flex items-center gap-2', steps.indexOf(step) >= index ? 'text-[#001e3c]' : 'text-zinc-400')}>
            <span className={cn('flex h-6 w-6 items-center justify-center rounded-full border', steps.indexOf(step) >= index ? 'border-[#001e3c] bg-[#001e3c] text-white' : 'border-zinc-300')}>{index + 1}</span>
            <span className="hidden sm:inline">{t(value === 'company' ? 'stepCompany' : value === 'account' ? 'stepAccount' : 'stepVerify')}</span>
            {index < steps.length - 1 ? <span className="mx-1 h-px w-6 bg-zinc-300" /> : null}
          </li>
        ))}
      </ol>

      {step === 'company' ? (
        <form
          className="space-y-4 rounded-2xl border border-zinc-200 bg-white p-5"
          onSubmit={(event) => {
            event.preventDefault();
            if (validateCompany()) setStep('account');
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="reg-company" className={labelClass}>{t('companyName')}</Label>
            <Input id="reg-company" autoComplete="organization" className={cn(inputClass, errors.companyName && 'border-red-400')} value={form.companyName} maxLength={140} onChange={(event) => set('companyName', event.target.value)} />
            {fieldError('companyName')}
          </div>
          {industries.length > 0 ? (
            <div className="space-y-1.5">
              <Label className={labelClass}>{t('industry')}</Label>
              <p className="text-xs text-zinc-500">{t('industryHint')}</p>
              <div className="grid max-h-64 grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2" role="radiogroup">
                {[...industries, { key: '', name: { en: t('industryNone'), fr: t('industryNone') }, description: { en: '', fr: '' }, icon: '' }].map((industry) => (
                  <button
                    key={industry.key || 'none'}
                    type="button"
                    role="radio"
                    aria-checked={form.industryKey === industry.key}
                    data-testid={`registration-industry-${industry.key || 'none'}`}
                    onClick={() => set('industryKey', industry.key)}
                    className={cn(
                      'flex items-start gap-2 rounded-lg border p-2.5 text-left text-sm transition-colors',
                      form.industryKey === industry.key ? 'border-[#001e3c] bg-[#001e3c]/5' : 'border-zinc-200 hover:border-zinc-300'
                    )}
                  >
                    <Building2 className="mt-0.5 h-4 w-4 shrink-0 text-zinc-500" />
                    <span className="min-w-0">
                      <span className="block font-medium text-zinc-900">{industry.name[locale] || industry.name.en}</span>
                      {industry.description[locale] ? <span className="line-clamp-2 block text-xs text-zinc-500">{industry.description[locale]}</span> : null}
                    </span>
                  </button>
                ))}
              </div>
              {fieldError('industryKey')}
            </div>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="reg-country" className={labelClass}>{t('country')}</Label>
              <Input id="reg-country" autoComplete="country-name" className={inputClass} value={form.country} maxLength={80} onChange={(event) => set('country', event.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="reg-vat" className={labelClass}>{t('vatNumber')}</Label>
              <Input id="reg-vat" className={inputClass} value={form.vatNumber} maxLength={40} onChange={(event) => set('vatNumber', event.target.value)} />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="reg-phone" className={labelClass}>{t('phone')}</Label>
            <Input id="reg-phone" type="tel" autoComplete="tel" className={inputClass} value={form.phone} maxLength={40} onChange={(event) => set('phone', event.target.value)} />
          </div>
          <Button type="submit" className="h-11 w-full bg-[#001e3c] text-white hover:bg-[#002b54]" data-testid="registration-next">
            <span className="flex items-center gap-2">{t('next')}<ArrowRight className="h-4 w-4" /></span>
          </Button>
        </form>
      ) : null}

      {step === 'account' ? (
        <form
          className="space-y-4 rounded-2xl border border-zinc-200 bg-white p-5"
          onSubmit={(event) => {
            event.preventDefault();
            void submitRegistration();
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="reg-name" className={labelClass}>{t('ownerName')}</Label>
            <Input id="reg-name" autoComplete="name" className={cn(inputClass, errors.ownerName && 'border-red-400')} value={form.ownerName} maxLength={140} onChange={(event) => set('ownerName', event.target.value)} />
            {fieldError('ownerName')}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="reg-email" className={labelClass}>{t('email')}</Label>
            <Input id="reg-email" type="email" autoComplete="email" className={cn(inputClass, errors.email && 'border-red-400')} value={form.email} maxLength={200} onChange={(event) => set('email', event.target.value)} />
            {fieldError('email')}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="reg-password" className={labelClass}>{t('password')}</Label>
            <div className="relative">
              <Input id="reg-password" type={showPassword ? 'text' : 'password'} autoComplete="new-password" className={cn(inputClass, 'pr-10', errors.password && 'border-red-400')} value={form.password} onChange={(event) => set('password', event.target.value)} />
              <button type="button" onClick={() => setShowPassword((value) => !value)} className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-600" aria-label="toggle password visibility">
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
            {fieldError('password')}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="reg-confirm" className={labelClass}>{t('confirmPassword')}</Label>
            <Input id="reg-confirm" type="password" autoComplete="new-password" className={cn(inputClass, errors.confirmPassword && 'border-red-400')} value={form.confirmPassword} onChange={(event) => set('confirmPassword', event.target.value)} />
            {fieldError('confirmPassword')}
          </div>
          <label className="flex items-start gap-2 text-sm text-zinc-700">
            <Checkbox checked={form.acceptTerms} onCheckedChange={(value) => set('acceptTerms', value === true)} data-testid="registration-terms" className="mt-0.5" />
            <span>{t('acceptTerms')}</span>
          </label>
          {fieldError('acceptTerms')}
          <p className="rounded-lg bg-zinc-50 p-3 text-xs text-zinc-500">{t('trialNotice')}</p>
          <div className="flex gap-2">
            <Button type="button" variant="outline" className="h-11" onClick={() => setStep('company')}>
              <ArrowLeft className="h-4 w-4" />
              {t('back')}
            </Button>
            <Button type="submit" className="h-11 flex-1 bg-[#001e3c] text-white hover:bg-[#002b54]" disabled={busy} data-testid="registration-submit">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : t('submit')}
            </Button>
          </div>
        </form>
      ) : null}

      {step === 'verify' ? (
        <form
          className="space-y-4 rounded-2xl border border-zinc-200 bg-white p-5"
          onSubmit={(event) => {
            event.preventDefault();
            void verify();
          }}
        >
          <div className="flex items-start gap-3">
            <div className="rounded-lg bg-zinc-900 p-2 text-white">
              <MailCheck className="h-4 w-4" />
            </div>
            <p className="text-sm text-zinc-600">{t('codeSentTo', { email: form.email })}</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="reg-code" className={labelClass}>{t('code')}</Label>
            <Input
              id="reg-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              className={cn(inputClass, 'text-center text-2xl tracking-[0.5em]', errors.code && 'border-red-400')}
              value={code}
              onChange={(event) => {
                setCode(event.target.value.replace(/\D/g, '').slice(0, 6));
                setErrors({});
              }}
              data-testid="registration-code"
            />
            {fieldError('code')}
          </div>
          <Button type="submit" className="h-11 w-full bg-[#001e3c] text-white hover:bg-[#002b54]" disabled={busy} data-testid="registration-verify">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : t('verify')}
          </Button>
          <button type="button" onClick={() => void resend()} disabled={busy || resendSeconds > 0} className="w-full text-center text-sm font-medium text-[#001e3c] disabled:text-zinc-400">
            {resendSeconds > 0 ? t('resendIn', { seconds: resendSeconds }) : t('resend')}
          </button>
        </form>
      ) : null}

      <div className="space-y-2 text-center text-sm text-zinc-500">
        <p>
          {t('alreadyAccount')}{' '}
          <Link href="/login" className="font-semibold text-[#001e3c] underline-offset-4 hover:underline">
            {t('login')}
          </Link>
        </p>
        <p className="text-xs">{t('invitationHint')}</p>
      </div>
    </div>
  );
}
