'use client';

import { useEffect, useState } from 'react';

import { DownloadIcon, ShareIcon, XIcon } from 'lucide-react';

import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { INSTALL_DISMISSED_KEY, isIosDevice, isStandaloneDisplay } from '@/lib/pwa/client';
import { translate } from '@/lib/i18n/messages';

type BeforeInstallPromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> };

function readDismissed(): boolean {
  try {
    return window.localStorage.getItem(INSTALL_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

function initialMode(): 'hidden' | 'ios' | 'wait' {
  if (typeof window === 'undefined') return 'hidden';
  const standalone = isStandaloneDisplay(window.matchMedia('(display-mode: standalone)').matches, (navigator as Navigator & { standalone?: boolean }).standalone);
  if (standalone || readDismissed()) return 'hidden';
  return isIosDevice(navigator.userAgent, navigator.maxTouchPoints) ? 'ios' : 'wait';
}

/**
 * M05/F3: "Install ROBY HUB". Android / desktop Chrome: shown when the browser fires beforeinstallprompt, the button
 * opens the native prompt. iOS: a "Share → Add to Home Screen" hint. Hidden in the installed app; "dismiss" is
 * remembered per browser (localStorage, wrapped in try/catch).
 */
export function InstallPrompt() {
  const { locale } = useLocale();
  const t = (key: string) => translate(locale, `pwa.install.${key}`);
  const [mode, setMode] = useState<'hidden' | 'ios' | 'wait'>(initialMode);
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null);

  useEffect(() => {
    if (mode !== 'wait') return;
    const onPrompt = (event: Event) => {
      event.preventDefault();
      setDeferred(event as BeforeInstallPromptEvent);
    };
    const onInstalled = () => setMode('hidden');
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, [mode]);

  function dismiss() {
    try {
      window.localStorage.setItem(INSTALL_DISMISSED_KEY, '1');
    } catch {
      // Storage unavailable: hidden for this visit only.
    }
    setMode('hidden');
  }

  async function install() {
    if (!deferred) return;
    await deferred.prompt();
    const choice = await deferred.userChoice.catch(() => null);
    setDeferred(null);
    if (choice?.outcome === 'accepted') setMode('hidden');
  }

  if (mode === 'hidden' || (mode === 'wait' && !deferred)) return null;

  return (
    <div className="flex items-start gap-3 rounded-2xl border bg-card p-3 text-sm" data-testid="pwa-install-card">
      {mode === 'ios' ? <ShareIcon className="mt-0.5 size-5 shrink-0" aria-hidden /> : <DownloadIcon className="mt-0.5 size-5 shrink-0" aria-hidden />}
      <div className="min-w-0 flex-1 space-y-2">
        <p className="font-semibold">{t('title')}</p>
        {mode === 'ios' ? (
          <p className="text-muted-foreground" data-testid="pwa-install">
            {t('iosSteps')}
          </p>
        ) : (
          <Button type="button" className="min-h-11" onClick={() => void install()} data-testid="pwa-install">
            <DownloadIcon className="size-4" aria-hidden />
            {t('button')}
          </Button>
        )}
      </div>
      <Button type="button" variant="ghost" size="icon" className="size-11 shrink-0" aria-label={t('dismiss')} onClick={dismiss} data-testid="pwa-install-dismiss">
        <XIcon className="size-4" aria-hidden />
      </Button>
    </div>
  );
}
