'use client';

import { useEffect, useState } from 'react';

import { BellIcon, BellOffIcon, CheckCircle2Icon, Loader2Icon, ShareIcon } from 'lucide-react';

import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { isIosDevice, isStandaloneDisplay, pushSupport, urlBase64ToUint8Array, type PushSupport } from '@/lib/pwa/client';
import { SERVICE_WORKER_URL } from '@/lib/pwa/constants';
import { translate } from '@/lib/i18n/messages';

type State = 'checking' | 'idle' | 'working' | 'on' | 'denied' | 'failed' | 'not_configured';

function detectSupport(): PushSupport {
  if (typeof window === 'undefined') return 'unsupported';
  const standalone = isStandaloneDisplay(window.matchMedia('(display-mode: standalone)').matches, (navigator as Navigator & { standalone?: boolean }).standalone);
  return pushSupport({
    hasNotification: 'Notification' in window,
    hasServiceWorker: 'serviceWorker' in navigator,
    hasPushManager: 'PushManager' in window,
    ios: isIosDevice(navigator.userAgent, navigator.maxTouchPoints),
    standalone,
  });
}

async function workerRegistration(): Promise<ServiceWorkerRegistration> {
  const existing = await navigator.serviceWorker.getRegistration('/');
  if (!existing) await navigator.serviceWorker.register(SERVICE_WORKER_URL, { scope: '/' });
  return navigator.serviceWorker.ready;
}

/**
 * M05/F3: "Enable notifications" card. Permission is asked ONLY on the button (a user gesture; never on load). It
 * registers /sw.js when needed (M05-D35), subscribes with NEXT_PUBLIC_VAPID_PUBLIC_KEY and POSTs the subscription to
 * /api/push/subscribe. iOS Safari outside the installed app gets "Share → Add to Home Screen" instructions instead.
 */
export function PushEnableCard() {
  const { locale } = useLocale();
  const t = (key: string) => translate(locale, `pwa.push.${key}`);
  const [support] = useState<PushSupport>(detectSupport);
  const [state, setState] = useState<State>(() => {
    if (support !== 'supported') return 'idle';
    if (Notification.permission === 'denied') return 'denied';
    return Notification.permission === 'granted' ? 'checking' : 'idle';
  });

  // Already granted: "on" when this browser still holds a subscription (re-sent so the server knows this device).
  useEffect(() => {
    if (state !== 'checking') return;
    let active = true;
    void (async () => {
      try {
        const registration = await navigator.serviceWorker.getRegistration('/');
        const subscription = registration ? await registration.pushManager.getSubscription() : null;
        if (subscription) {
          await fetch('/api/push/subscribe', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(subscription.toJSON()) });
        }
        if (active) setState(subscription ? 'on' : 'idle');
      } catch {
        if (active) setState('idle');
      }
    })();
    return () => {
      active = false;
    };
  }, [state]);

  async function enable() {
    const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? '';
    if (!publicKey.trim()) {
      setState('not_configured');
      return;
    }
    setState('working');
    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        setState(permission === 'denied' ? 'denied' : 'idle');
        return;
      }
      const registration = await workerRegistration();
      const subscription =
        (await registration.pushManager.getSubscription()) ??
        (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(publicKey) }));
      const response = await fetch('/api/push/subscribe', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(subscription.toJSON()) });
      setState(response.ok ? 'on' : 'failed');
    } catch {
      setState('failed');
    }
  }

  if (support === 'unsupported') {
    return (
      <div className="flex items-start gap-3 rounded-2xl border bg-card p-3 text-sm" data-testid="push-card" data-state="unsupported">
        <BellOffIcon className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden />
        <p>{t('unsupported')}</p>
      </div>
    );
  }

  if (support === 'ios_needs_install') {
    return (
      <div className="flex items-start gap-3 rounded-2xl border bg-card p-3 text-sm" data-testid="push-card" data-state="ios_needs_install">
        <ShareIcon className="mt-0.5 size-5 shrink-0" aria-hidden />
        <div className="space-y-1">
          <p className="font-semibold">{t('iosTitle')}</p>
          <p className="text-muted-foreground">{t('iosSteps')}</p>
        </div>
      </div>
    );
  }

  if (state === 'on') {
    return (
      <div className="flex items-center gap-3 rounded-2xl border border-emerald-700/40 bg-emerald-50 p-3 text-sm text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100" data-testid="push-card" data-state="on" role="status">
        <CheckCircle2Icon className="size-5 shrink-0" aria-hidden />
        <p>{t('on')}</p>
      </div>
    );
  }

  return (
    <div className="space-y-2 rounded-2xl border bg-card p-3 text-sm" data-testid="push-card" data-state={state}>
      <div className="flex items-start gap-3">
        <BellIcon className="mt-0.5 size-5 shrink-0" aria-hidden />
        <div className="space-y-1">
          <p className="font-semibold">{t('title')}</p>
          <p className="text-muted-foreground">{t('description')}</p>
        </div>
      </div>
      {state === 'denied' ? (
        <p className="text-sm text-red-700 dark:text-red-300" role="alert">
          {t('denied')}
        </p>
      ) : state === 'failed' ? (
        <p className="text-sm text-red-700 dark:text-red-300" role="alert">
          {t('failed')}
        </p>
      ) : state === 'not_configured' ? (
        <p className="text-sm text-muted-foreground" role="status">
          {t('notConfigured')}
        </p>
      ) : null}
      {state !== 'denied' && state !== 'not_configured' ? (
        <Button type="button" className="min-h-11 w-full sm:w-auto" disabled={state === 'working' || state === 'checking'} onClick={() => void enable()} data-testid="push-enable">
          {state === 'working' || state === 'checking' ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <BellIcon className="size-4" aria-hidden />}
          {t('enable')}
        </Button>
      ) : null}
    </div>
  );
}
