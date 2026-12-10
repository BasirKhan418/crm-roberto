'use client';

import { useRef, useState } from 'react';

import { SendIcon } from 'lucide-react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import type { Locale } from '@/components/providers/locale-provider';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { apiMessageText } from '@/hooks/business-query';
import { requestCompanyModule, type DiscoverableModuleItem } from '@/hooks/useCompanyModules';
import { formatModulePrice } from '@/lib/modules/modules-page';

import { modulesText } from './modules-text';

const MESSAGE_MAX = 1000;

/** M09/F2 section 3 "Discover more modules": public modules not entitled yet, each with "Request this module". */
export function DiscoverModulesSection({
  items,
  isLoading,
  error,
  locale,
  canRequest,
  onRetry,
  onRequested,
}: {
  items: DiscoverableModuleItem[];
  isLoading: boolean;
  error: string | null;
  locale: Locale;
  canRequest: boolean;
  onRetry: () => void;
  onRequested: () => void;
}) {
  const t = modulesText(locale);
  const [target, setTarget] = useState<DiscoverableModuleItem | null>(null);
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const openerRef = useRef<HTMLElement | null>(null);
  const targetName = target ? target.name[locale] || target.name.en : '';

  function open(item: DiscoverableModuleItem, opener: HTMLElement) {
    openerRef.current = opener;
    setMessage('');
    setTarget(item);
  }

  async function send() {
    if (!target) return;
    setSending(true);
    const result = await requestCompanyModule(target.key, message);
    setSending(false);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message, 'settingsModules.page.discover.failed'));
      return;
    }
    toast.success(t('discover.sent'));
    setTarget(null);
    onRequested();
  }

  return (
    <section className="space-y-4" aria-labelledby="modules-discover-title" data-testid="modules-discover">
      <div className="space-y-1">
        <h2 id="modules-discover-title" className="text-lg font-semibold">
          {t('discover.title')}
        </h2>
        <p className="text-sm text-muted-foreground">{t('discover.description')}</p>
      </div>
      {isLoading ? (
        <div className="grid gap-3 md:grid-cols-2" role="status" aria-label={t('discover.title')}>
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-28 w-full" />
        </div>
      ) : error ? (
        <div className="space-y-2">
          <ErrorMessage message={error} />
          <Button type="button" variant="outline" size="sm" onClick={onRetry}>
            {t('retry')}
          </Button>
        </div>
      ) : items.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border/80 bg-muted/25 px-4 py-6 text-center text-sm text-muted-foreground">{t('discover.empty')}</p>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {items.map((item) => {
            const name = item.name[locale] || item.name.en;
            const description = item.description[locale] || item.description.en;
            const price = formatModulePrice(item.prices.monthlyCents, locale, item.prices.currency);
            return (
              <li key={item.key} className="flex flex-col gap-3 rounded-xl border border-border/60 bg-card p-4 shadow-sm" data-testid={`module-discover-${item.key}`}>
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-semibold">{name}</h3>
                    <Badge variant="outline">{t(`categories.${item.category}`)}</Badge>
                    {item.recommended ? (
                      <Badge className="bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200" data-testid={`module-recommended-${item.key}`}>
                        {t('discover.recommended')}
                      </Badge>
                    ) : null}
                  </div>
                  {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
                  {price || item.trialDays > 0 ? (
                    <p className="text-sm font-medium">
                      {[price ? t('discover.price', { price }) : null, item.trialDays > 0 ? t('discover.trial', { days: item.trialDays }) : null].filter(Boolean).join(' · ')}
                    </p>
                  ) : null}
                </div>
                {canRequest ? (
                  <Button
                    type="button"
                    variant="outline"
                    className="mt-auto min-h-11 self-start"
                    data-testid={`module-request-${item.key}`}
                    onClick={(event) => open(item, event.currentTarget)}
                  >
                    <SendIcon className="size-4" aria-hidden />
                    {t('discover.request')}
                    <span className="sr-only">: {name}</span>
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      <Dialog open={target !== null} onOpenChange={(next) => !next && !sending && setTarget(null)}>
        <DialogContent
          data-testid="module-request-dialog"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            openerRef.current?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>{t('discover.dialogTitle', { name: targetName })}</DialogTitle>
            <DialogDescription>{t('discover.dialogDescription')}</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="module-request-message">{t('discover.messageLabel')}</Label>
            <Textarea
              id="module-request-message"
              data-testid="module-request-message"
              value={message}
              maxLength={MESSAGE_MAX}
              rows={4}
              placeholder={t('discover.messagePlaceholder')}
              onChange={(event) => setMessage(event.target.value)}
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" className="min-h-11" disabled={sending} onClick={() => setTarget(null)}>
              {t('discover.cancel')}
            </Button>
            <Button type="button" className="min-h-11" data-testid="module-request-send" disabled={sending} onClick={() => void send()}>
              {sending ? t('discover.sending') : t('discover.send')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
