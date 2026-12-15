'use client';

import { useState } from 'react';
import useSWR from 'swr';

import { BellRingIcon, Loader2Icon } from 'lucide-react';
import { toast } from 'sonner';

import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { apiFieldErrors, apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { fetchJson } from '@/hooks/useCustomFields';
import { translate } from '@/lib/i18n/messages';
import { DEFAULT_PHONE_COUNTRY_CODE, toE164 } from '@/lib/notifications/phone-input';
import { E164_PATTERN } from '@/validators/push.schema';

type Prefs = { push: boolean; email: boolean; sms: boolean; phone: string | null };
type PrefsResponse = { success: boolean; prefs: Prefs };
type TestResponse = { sent: number; failed: number; reason?: 'not_configured' | 'no_subscription' | 'push_disabled' };

const CHANNELS = ['push', 'email', 'sms'] as const;

/**
 * M05/F4: the caller's notification preferences (GET|PATCH /api/me/notification-prefs): push / email / SMS switches
 * (saved at once), the SMS phone (E.164, Luxembourg +352 by default) and "Send test notification" (POST /api/push/test,
 * the answer's reason explains why nothing arrived).
 */
export function NotificationPrefsCard() {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `notificationPrefs.ui.${key}`, vars);
  const { data, error, isLoading, mutate } = useSWR<PrefsResponse>('/api/me/notification-prefs', fetchJson, { revalidateOnFocus: false });
  const [phone, setPhone] = useState<string | null>(null);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const prefs = data?.prefs ?? null;
  const phoneValue = phone ?? prefs?.phone ?? '';

  async function patch(body: Partial<Prefs>, what: string) {
    setSaving(what);
    const result = await sendBusinessRequest<PrefsResponse>('/api/me/notification-prefs', 'PATCH', body);
    setSaving(null);
    if (!result.ok) {
      const fields = apiFieldErrors(locale, result.errors);
      if (fields.phone) setPhoneError(fields.phone);
      else toast.error(apiMessageText(locale, result.message));
      return false;
    }
    await mutate(result.data, { revalidate: false });
    toast.success(t('saved'));
    return true;
  }

  async function savePhone() {
    const normalized = toE164(phoneValue);
    if (normalized && !E164_PATTERN.test(normalized)) {
      setPhoneError(translate(locale, 'notificationPrefs.validation.invalidPhone'));
      return;
    }
    setPhoneError(null);
    if (await patch({ phone: normalized }, 'phone')) setPhone(null);
  }

  async function sendTest() {
    setTesting(true);
    const result = await sendBusinessRequest<TestResponse>('/api/push/test', 'POST');
    setTesting(false);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    if (result.data.reason) toast.info(t(`testReasons.${result.data.reason}`));
    else if (result.data.sent > 0) toast.success(t('testSent', { count: result.data.sent }));
    else toast.error(t('testFailed'));
  }

  return (
    <Card id="notification-preferences" className="scroll-mt-20" data-testid="notification-prefs">
      <CardHeader className="border-b">
        <CardTitle className="flex items-center gap-2">
          <BellRingIcon className="size-5" aria-hidden />
          {t('title')}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 pt-4">
        {error ? (
          <div className="space-y-2">
            <ErrorMessage message={t('loadFailed')} />
            <Button type="button" variant="outline" size="sm" onClick={() => void mutate()}>
              {t('retry')}
            </Button>
          </div>
        ) : isLoading || !prefs ? (
          <Skeleton className="h-40 w-full rounded-xl" role="status" aria-busy="true" aria-label={t('loading')} />
        ) : (
          <>
            <p className="text-sm text-muted-foreground">{t('description')}</p>
            <ul className="divide-y rounded-xl border">
              {CHANNELS.map((channel) => (
                <li key={channel} className="flex min-h-14 items-center justify-between gap-3 px-3 py-2">
                  <div>
                    <Label htmlFor={`prefs-${channel}`} className="text-sm font-medium">
                      {t(`channels.${channel}.title`)}
                    </Label>
                    <p className="text-xs text-muted-foreground">{t(`channels.${channel}.description`)}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    {saving === channel ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
                    <Switch
                      id={`prefs-${channel}`}
                      checked={prefs[channel]}
                      disabled={saving !== null}
                      onCheckedChange={(value) => void patch({ [channel]: value }, channel)}
                      data-testid={`prefs-${channel}`}
                    />
                  </div>
                </li>
              ))}
            </ul>
            <div className="space-y-1.5 sm:max-w-sm">
              <Label htmlFor="prefs-phone">{t('phone')}</Label>
              <div className="flex gap-2">
                <Input
                  id="prefs-phone"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  placeholder={`${DEFAULT_PHONE_COUNTRY_CODE} 621 123 456`}
                  value={phoneValue}
                  aria-invalid={Boolean(phoneError)}
                  aria-describedby={phoneError ? 'prefs-phone-error prefs-phone-hint' : 'prefs-phone-hint'}
                  onChange={(event) => {
                    // Test report v3 I17: only phone characters are kept (an e-mail address cannot be typed in), and
                    // the format is checked as soon as the field is left.
                    setPhone(event.target.value.replace(/[^\d\s()+.-]/g, ''));
                    setPhoneError(null);
                  }}
                  onBlur={() => {
                    const normalized = toE164(phoneValue);
                    if (phone !== null && normalized && !E164_PATTERN.test(normalized)) setPhoneError(translate(locale, 'notificationPrefs.validation.invalidPhone'));
                  }}
                  data-testid="prefs-phone"
                />
                <Button type="button" variant="outline" className="min-h-10 shrink-0" disabled={saving !== null || phone === null || Boolean(phoneError)} onClick={() => void savePhone()} data-testid="prefs-phone-save">
                  {saving === 'phone' ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
                  {t('savePhone')}
                </Button>
              </div>
              <p id="prefs-phone-hint" className="text-xs text-muted-foreground">
                {t('phoneHint')}
              </p>
              {phoneError ? (
                <p id="prefs-phone-error" className="text-xs text-red-700 dark:text-red-300" role="alert">
                  {phoneError}
                </p>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-3 border-t pt-4">
              <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" disabled={testing} onClick={() => void sendTest()} data-testid="push-test">
                {testing ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <BellRingIcon className="size-4" aria-hidden />}
                {t('sendTest')}
              </Button>
              <p className="text-xs text-muted-foreground">{t('testHint')}</p>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
