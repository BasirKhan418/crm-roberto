'use client';

import { useState, type KeyboardEvent } from 'react';

import { CopyIcon, Loader2Icon, MailIcon, MessageCircleIcon, Share2Icon, XIcon } from 'lucide-react';
import { toast } from 'sonner';

import { useLocale } from '@/components/providers/locale-provider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { apiFieldErrors, apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { useShareLinks } from '@/hooks/useDocuments';
import { formatDateTime } from '@/lib/business-center/format';
import { translate } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';

export type ShareResource = { resourceType: 'document_version' | 'quote_pdf' | 'invoice_pdf'; resourceId: string; documentVersionId?: string; name: string };

const EXPIRY_PRESETS = { '24h': 24, '7d': 168, '30d': 720 } as const;
type ExpiryChoice = keyof typeof EXPIRY_PRESETS | 'custom';

const STATUS_STYLES: Record<string, string> = {
  active: 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-200',
  expired: 'border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200',
  revoked: 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-200',
  exhausted: 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200',
};

type LinkRow = { _id: string; status: string; expiresAt: string; downloadCount: number; maxDownloads?: number | null; createdByName?: string | null; documentVersionId?: string | null };

/**
 * M03/F5: create a secure expiring link (shown once: the server keeps only its hash, D35/D36), copy it, share it
 * with the phone's share sheet or WhatsApp, email it, and list/revoke the resource's existing links.
 */
export function ShareDialog({ open, onOpenChange, resource }: { open: boolean; onOpenChange: (open: boolean) => void; resource: ShareResource }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `share.ui.${key}`, vars);
  const { links, mutate } = useShareLinks(open ? { resourceType: resource.resourceType, resourceId: resource.resourceId } : null);
  const [expiry, setExpiry] = useState<ExpiryChoice>('7d');
  const [customHours, setCustomHours] = useState('48');
  const [maxDownloads, setMaxDownloads] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<{ id: string; url: string; token: string } | null>(null);
  const [recipients, setRecipients] = useState<string[]>([]);
  const [recipientDraft, setRecipientDraft] = useState('');
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const canNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  async function create() {
    const hours = expiry === 'custom' ? Number(customHours) : EXPIRY_PRESETS[expiry];
    const local: Record<string, string> = {};
    if (!Number.isInteger(hours) || hours < 1 || hours > 720) local.expiresInHours = translate(locale, 'share.validation.invalidExpiry');
    const limit = maxDownloads.trim() ? Number(maxDownloads) : null;
    if (limit !== null && (!Number.isInteger(limit) || limit < 1 || limit > 100)) local.maxDownloads = translate(locale, 'share.validation.invalidMaxDownloads');
    setErrors(local);
    if (Object.keys(local).length > 0) return;
    setBusy(true);
    const result = await sendBusinessRequest<{ item: { _id: string; url: string } }>('/api/share-links', 'POST', {
      resourceType: resource.resourceType,
      resourceId: resource.resourceId,
      ...(resource.documentVersionId ? { documentVersionId: resource.documentVersionId } : {}),
      expiresInHours: hours,
      maxDownloads: limit,
    });
    setBusy(false);
    if (!result.ok) {
      setErrors(apiFieldErrors(locale, result.errors));
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    const url = result.data.item.url;
    setCreated({ id: result.data.item._id, url, token: url.split('/').pop() ?? '' });
    toast.success(t('created'));
    await mutate();
  }

  async function copy() {
    if (!created) return;
    try {
      await navigator.clipboard.writeText(created.url);
      toast.success(t('copied'));
    } catch {
      toast.error(t('copyFailed'));
    }
  }

  async function nativeShare() {
    if (!created) return;
    try {
      await navigator.share({ title: resource.name, url: created.url });
    } catch {
      // The user closed the share sheet.
    }
  }

  function addRecipient() {
    const value = recipientDraft.trim().replace(/[,;]$/, '').toLowerCase();
    if (!value) return;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
      setErrors((prev) => ({ ...prev, to: translate(locale, 'share.validation.invalidEmail') }));
      return;
    }
    setErrors((prev) => ({ ...prev, to: '' }));
    setRecipients((prev) => (prev.includes(value) || prev.length >= 10 ? prev : [...prev, value]));
    setRecipientDraft('');
  }

  function onRecipientKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter' || event.key === ',' || event.key === ';') {
      event.preventDefault();
      addRecipient();
    }
  }

  async function sendEmail() {
    if (!created) return;
    const pending = recipientDraft.trim() ? [...recipients, recipientDraft.trim().toLowerCase()] : recipients;
    if (pending.length === 0) {
      setErrors((prev) => ({ ...prev, to: translate(locale, 'share.validation.recipientsRequired') }));
      return;
    }
    setSending(true);
    const result = await sendBusinessRequest<{ item: { sent: number } }>(`/api/share-links/${created.id}/email`, 'POST', { to: pending, message, token: created.token, locale });
    setSending(false);
    if (!result.ok) {
      const fieldErrors = apiFieldErrors(locale, result.errors);
      setErrors((prev) => ({ ...prev, to: Object.entries(fieldErrors).find(([field]) => field.startsWith('to'))?.[1] ?? '' }));
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('emailSent', { count: result.data.item.sent }));
    setRecipients([]);
    setRecipientDraft('');
    setMessage('');
  }

  async function revoke(id: string) {
    const result = await sendBusinessRequest(`/api/share-links/${id}`, 'DELETE');
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('revoked'));
    await mutate();
  }

  const whatsappHref = created ? `https://wa.me/?text=${encodeURIComponent(t('whatsappText', { name: resource.name, url: created.url }))}` : '#';
  const rows = links as unknown as LinkRow[];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(var(--app-viewport-height)-2rem)] overflow-y-auto sm:max-w-lg" data-testid="share-dialog">
        <DialogHeader>
          <DialogTitle>{t('dialogTitle', { name: resource.name })}</DialogTitle>
          <DialogDescription>{t('dialogDescription')}</DialogDescription>
        </DialogHeader>

        {!created ? (
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="share-expiry">{t('expiry')}</Label>
                <select
                  id="share-expiry"
                  className="h-11 w-full rounded-md border bg-background px-2 text-sm sm:h-9"
                  value={expiry}
                  onChange={(event) => setExpiry(event.target.value as ExpiryChoice)}
                  data-testid="share-expiry"
                >
                  <option value="24h">{t('expiry24h')}</option>
                  <option value="7d">{t('expiry7d')}</option>
                  <option value="30d">{t('expiry30d')}</option>
                  <option value="custom">{t('expiryCustom')}</option>
                </select>
              </div>
              {expiry === 'custom' ? (
                <div className="space-y-1.5">
                  <Label htmlFor="share-custom-hours">{t('customHours')}</Label>
                  <Input id="share-custom-hours" inputMode="numeric" value={customHours} onChange={(event) => setCustomHours(event.target.value)} data-testid="share-custom-hours" />
                </div>
              ) : null}
            </div>
            {errors.expiresInHours ? (
              <p className="text-xs text-destructive" role="alert">
                {errors.expiresInHours}
              </p>
            ) : null}
            <div className="space-y-1.5">
              <Label htmlFor="share-max-downloads">{t('maxDownloads')}</Label>
              <Input id="share-max-downloads" inputMode="numeric" value={maxDownloads} onChange={(event) => setMaxDownloads(event.target.value)} aria-describedby="share-max-downloads-hint" data-testid="share-max-downloads" />
              <p id="share-max-downloads-hint" className="text-xs text-muted-foreground">
                {t('maxDownloadsHint')}
              </p>
              {errors.maxDownloads ? (
                <p className="text-xs text-destructive" role="alert">
                  {errors.maxDownloads}
                </p>
              ) : null}
            </div>
            <Button type="button" className="min-h-11 w-full sm:min-h-9" disabled={busy} onClick={() => void create()} data-testid="share-create">
              {busy ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
              {t('create')}
            </Button>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="share-url">{t('urlLabel')}</Label>
              <div className="flex gap-2">
                <Input id="share-url" readOnly value={created.url} onFocus={(event) => event.currentTarget.select()} className="min-w-0 font-mono text-xs" data-testid="share-url" />
                <Button type="button" variant="outline" className="min-h-11 shrink-0 sm:min-h-9" onClick={() => void copy()} data-testid="share-copy">
                  <CopyIcon className="size-4" aria-hidden />
                  {t('copy')}
                </Button>
              </div>
              <p className="text-xs font-medium text-amber-700 dark:text-amber-300">{t('onceWarning')}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              {canNativeShare ? (
                <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={() => void nativeShare()} data-testid="share-native">
                  <Share2Icon className="size-4" aria-hidden />
                  {t('native')}
                </Button>
              ) : null}
              <Button asChild variant="outline" className="min-h-11 sm:min-h-9">
                <a href={whatsappHref} target="_blank" rel="noopener noreferrer" data-testid="share-whatsapp">
                  <MessageCircleIcon className="size-4" aria-hidden />
                  {t('whatsapp')}
                </a>
              </Button>
            </div>
            <fieldset className="space-y-2 rounded-md border p-3">
              <legend className="px-1 text-sm font-semibold">{t('emailTitle')}</legend>
              <Label htmlFor="share-email-to">{t('emailTo')}</Label>
              {recipients.length > 0 ? (
                <ul className="flex flex-wrap gap-1.5" aria-label={t('emailTo')}>
                  {recipients.map((email) => (
                    <li key={email} className="inline-flex items-center gap-1 rounded-full border bg-muted px-2 py-0.5 text-xs">
                      {email}
                      <button type="button" className="inline-flex size-6 items-center justify-center rounded-full hover:bg-background" aria-label={t('removeRecipient', { email })} onClick={() => setRecipients((prev) => prev.filter((value) => value !== email))}>
                        <XIcon className="size-3" aria-hidden />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
              <Input
                id="share-email-to"
                type="email"
                value={recipientDraft}
                placeholder={t('emailToPlaceholder')}
                onChange={(event) => setRecipientDraft(event.target.value)}
                onKeyDown={onRecipientKey}
                onBlur={addRecipient}
                aria-describedby="share-email-to-hint"
                aria-invalid={Boolean(errors.to)}
                data-testid="share-email-to"
              />
              <p id="share-email-to-hint" className="text-xs text-muted-foreground">
                {t('emailToHint')}
              </p>
              {errors.to ? (
                <p className="text-xs text-destructive" role="alert">
                  {errors.to}
                </p>
              ) : null}
              <Label htmlFor="share-email-message">{t('emailMessage')}</Label>
              <Textarea id="share-email-message" rows={2} maxLength={2000} value={message} onChange={(event) => setMessage(event.target.value)} data-testid="share-email-message" />
              <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" disabled={sending} onClick={() => void sendEmail()} data-testid="share-email-send">
                {sending ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <MailIcon className="size-4" aria-hidden />}
                {t('emailSend')}
              </Button>
            </fieldset>
          </div>
        )}

        <section className="space-y-2">
          <h3 className="text-sm font-semibold">{t('existingTitle')}</h3>
          {rows.length === 0 ? <p className="text-sm text-muted-foreground">{t('noLinks')}</p> : null}
          <ul className="space-y-2" data-testid="share-links">
            {rows.map((link) => (
              <li key={link._id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-2 text-sm" data-testid={`share-link-${link._id}`}>
                <div className="min-w-0 space-y-0.5">
                  <Badge variant="outline" className={cn('font-medium', STATUS_STYLES[link.status] ?? STATUS_STYLES.expired)} data-testid={`share-status-${link._id}`}>
                    {translate(locale, `share.statuses.${link.status}`)}
                  </Badge>
                  <p className="text-xs text-muted-foreground">
                    {t('expiresOn', { date: formatDateTime(locale, link.expiresAt) })} ·{' '}
                    {typeof link.maxDownloads === 'number' ? t('downloadsOf', { count: link.downloadCount, max: link.maxDownloads }) : t('downloads', { count: link.downloadCount })}
                    {link.createdByName ? ` · ${t('createdBy', { name: link.createdByName })}` : ''}
                  </p>
                </div>
                {link.status === 'active' ? (
                  <Button type="button" variant="outline" size="sm" className="min-h-11 text-destructive sm:min-h-8" onClick={() => void revoke(link._id)} data-testid={`share-revoke-${link._id}`}>
                    {t('revoke')}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      </DialogContent>
    </Dialog>
  );
}
