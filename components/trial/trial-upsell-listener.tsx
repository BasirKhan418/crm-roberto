'use client';

/**
 * Opens the "Subscribe" dialog wherever the API refuses something because of the free trial: every CRM request goes
 * through window.fetch, so the listener wraps it once (idempotent) and watches 402 answers carrying a TRIAL_* code
 * (lib/trial/http.ts). The page keeps its own error handling (the response is cloned, never consumed).
 */
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { LockIcon } from 'lucide-react';

import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { resolveTranslatedText, translate } from '@/lib/i18n/messages';
import { SUBSCRIBE_PATH, TRIAL_CODES, TRIAL_EXPIRED_CODE, TRIAL_LIMIT_CODE, type TrialCode } from '@/lib/trial/http';

export const TRIAL_UPSELL_EVENT = 'roby:trial-upsell';
type UpsellDetail = { code: TrialCode; message: string };

const WRAPPED = Symbol.for('roby.trialFetchWrapped');

function installFetchWrapper() {
  const current = window.fetch as typeof window.fetch & { [WRAPPED]?: boolean };
  if (current[WRAPPED]) return;
  const original = current.bind(window);
  const wrapped = (async (...args: Parameters<typeof fetch>) => {
    const response = await original(...args);
    if (response.status === 402) {
      response
        .clone()
        .json()
        .then((body: { code?: string; message?: string } | null) => {
          if (body?.code && (TRIAL_CODES as readonly string[]).includes(body.code)) {
            window.dispatchEvent(new CustomEvent<UpsellDetail>(TRIAL_UPSELL_EVENT, { detail: { code: body.code as TrialCode, message: body.message ?? '' } }));
          }
        })
        .catch(() => undefined);
    }
    return response;
  }) as typeof window.fetch & { [WRAPPED]?: boolean };
  wrapped[WRAPPED] = true;
  window.fetch = wrapped;
}

export function TrialUpsellListener() {
  const router = useRouter();
  const { locale } = useLocale();
  const [detail, setDetail] = useState<UpsellDetail | null>(null);

  useEffect(() => {
    installFetchWrapper();
    const onUpsell = (event: Event) => setDetail((event as CustomEvent<UpsellDetail>).detail);
    window.addEventListener(TRIAL_UPSELL_EVENT, onUpsell);
    return () => window.removeEventListener(TRIAL_UPSELL_EVENT, onUpsell);
  }, []);

  const title = !detail
    ? ''
    : detail.code === TRIAL_LIMIT_CODE
      ? translate(locale, 'trial.upsell.limitTitle')
      : detail.code === TRIAL_EXPIRED_CODE
        ? translate(locale, 'trial.upsell.expiredTitle')
        : translate(locale, 'trial.upsell.restrictedTitle');

  return (
    <Dialog open={Boolean(detail)} onOpenChange={(open) => (open ? null : setDetail(null))}>
      <DialogContent data-testid="trial-upsell-dialog" className="sm:max-w-md">
        <DialogHeader>
          <div className="mb-2 flex size-10 items-center justify-center rounded-full bg-amber-100 text-amber-700">
            <LockIcon className="size-5" aria-hidden />
          </div>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{detail ? resolveTranslatedText(locale, detail.message, translate(locale, 'trial.upsell.body')) : null}</DialogDescription>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">{translate(locale, 'trial.upsell.body')}</p>
        <DialogFooter className="gap-2 sm:gap-0">
          <Button type="button" variant="ghost" onClick={() => setDetail(null)}>
            {translate(locale, 'trial.upsell.later')}
          </Button>
          <Button
            type="button"
            data-testid="trial-upsell-subscribe"
            onClick={() => {
              setDetail(null);
              router.push(SUBSCRIBE_PATH);
            }}
          >
            {translate(locale, 'trial.upsell.subscribe')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
