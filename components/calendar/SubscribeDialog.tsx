'use client';

import { useState } from 'react';

import { CopyIcon, Loader2Icon, TriangleAlertIcon } from 'lucide-react';
import { toast } from 'sonner';
import useSWR from 'swr';

import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { fetchJson } from '@/hooks/useCustomFields';
import { formatDateTime } from '@/lib/business-center/format';
import { translate } from '@/lib/i18n/messages';

type FeedStatus = { success: boolean; item: { active: boolean; createdAt: string | null } };

/**
 * M03/F4: "Subscribe in Google / Outlook". The raw ICS URL is shown once, right after creation (the server only
 * keeps its hash, D22); afterwards the dialog only says whether a link is active and offers revoke/replace.
 */
export function SubscribeDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `calendar.ui.subscribe.${key}`, vars);
  const { data, mutate } = useSWR<FeedStatus>(open ? '/api/calendar/feed-token' : null, fetchJson, { revalidateOnFocus: false });
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const status = data?.item ?? null;

  async function generate() {
    setBusy(true);
    const result = await sendBusinessRequest<{ item: { url: string; createdAt: string } }>('/api/calendar/feed-token', 'POST');
    setBusy(false);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    setUrl(result.data.item.url);
    toast.success(t('created'));
    await mutate();
  }

  async function revoke() {
    setBusy(true);
    const result = await sendBusinessRequest('/api/calendar/feed-token', 'DELETE');
    setBusy(false);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    setUrl(null);
    toast.success(t('revoked'));
    await mutate();
  }

  async function copy() {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      toast.success(t('copied'));
    } catch {
      toast.error(t('copyFailed'));
    }
  }

  return (
    <Dialog
      guard={false}
      open={open}
      onOpenChange={(next) => {
        if (!next) setUrl(null);
        onOpenChange(next);
      }}
    >
      <DialogContent className="max-h-[calc(var(--app-viewport-height)-2rem)] overflow-y-auto sm:max-w-lg" data-testid="cal-subscribe-dialog">
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
          <DialogDescription>{t('description')}</DialogDescription>
        </DialogHeader>

        <p className="flex gap-2 rounded-md border border-amber-200 bg-amber-50 p-2 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100">
          <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
          {t('readOnlyWarning')}
        </p>

        {url ? (
          <div className="space-y-2">
            <Label htmlFor="cal-feed-url">{t('urlLabel')}</Label>
            <div className="flex gap-2">
              <Input id="cal-feed-url" readOnly value={url} onFocus={(event) => event.currentTarget.select()} className="min-w-0 font-mono text-xs" data-testid="cal-feed-url" />
              <Button type="button" variant="outline" className="min-h-11 shrink-0 sm:min-h-9" onClick={() => void copy()} data-testid="cal-feed-copy">
                <CopyIcon className="size-4" aria-hidden />
                {t('copy')}
              </Button>
            </div>
            <p className="text-xs font-medium text-destructive">{t('onceWarning')}</p>
          </div>
        ) : (
          <p className="text-sm" data-testid="cal-feed-status">
            {status?.active ? t('active', { date: formatDateTime(locale, status.createdAt) }) : t('inactive')}
          </p>
        )}

        <div className="grid gap-3 text-sm sm:grid-cols-2">
          <section className="rounded-md border p-3">
            <h3 className="mb-1 font-semibold">{t('googleTitle')}</h3>
            <p className="text-muted-foreground">{t('googleSteps')}</p>
          </section>
          <section className="rounded-md border p-3">
            <h3 className="mb-1 font-semibold">{t('outlookTitle')}</h3>
            <p className="text-muted-foreground">{t('outlookSteps')}</p>
          </section>
        </div>

        {status?.active && !url ? <p className="text-xs text-muted-foreground">{t('regenerateNote')}</p> : null}

        <DialogFooter className="gap-2 sm:justify-between">
          {status?.active ? (
            <Button type="button" variant="outline" className="min-h-11 text-destructive sm:min-h-9" disabled={busy} onClick={() => void revoke()} data-testid="cal-feed-revoke">
              {t('revoke')}
            </Button>
          ) : (
            <span />
          )}
          {!url ? (
            <Button type="button" className="min-h-11 sm:min-h-9" disabled={busy || !data} onClick={() => void generate()} data-testid="cal-feed-generate">
              {busy ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
              {status?.active ? t('regenerate') : t('generate')}
            </Button>
          ) : (
            <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={() => onOpenChange(false)}>
              {t('close')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
