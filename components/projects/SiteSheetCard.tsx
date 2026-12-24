'use client';

import { useState } from 'react';
import useSWR from 'swr';

import { ClipboardListIcon, EyeIcon, Loader2Icon, SendIcon } from 'lucide-react';
import { toast } from 'sonner';

import { useLocale } from '@/components/providers/locale-provider';
import { RecipientsField } from '@/components/send/RecipientsField';
import { SendHistoryPanel, useSendPrefill } from '@/components/send/SendHistoryPanel';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { apiFieldErrors, apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { useAuthMe } from '@/hooks/useAuthMe';
import { translate } from '@/lib/i18n/messages';
import { hasModuleActionAccess } from '@/lib/module-access';
import { checkRecipients, type SendRecipients } from '@/lib/send/recipients';

type SiteSheetInfo = { startDate: string | null; siteLead: { name: string; email: string | null; phone: string | null } | null; autoSend: { enabled: boolean; time: string; sentFor: string | null }; missing?: { phones: string[]; address: boolean } };

async function getJson<R>(url: string): Promise<R> {
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return (await response.json()) as R;
}

/**
 * Client spec 21 Dec 2026 §3.5 — « Fiche chantier » (no prices) for the site lead: preview, « Envoyer au
 * responsable » (shared send window, the site lead pre-filled), and the send scheduled the evening before the start.
 */
export function SiteSheetCard({ projectId, locked }: { projectId: string; locked?: boolean }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `siteSheet.ui.${key}`, vars);
  const { user } = useAuthMe();
  const canSend = hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey: 'progress', action: 'create' });
  const canSchedule = hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey: 'projects', action: 'edit' }) && !locked;
  const { data, mutate } = useSWR<SiteSheetInfo>(`/api/projects/${projectId}/site-sheet`, getJson, { revalidateOnFocus: false });
  const [sendOpen, setSendOpen] = useState(false);
  const [time, setTime] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function saveSchedule(enabled: boolean, nextTime: string) {
    setBusy(true);
    const result = await sendBusinessRequest(`/api/projects/${projectId}/site-sheet`, 'PUT', { enabled, time: nextTime });
    setBusy(false);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.errors?.[0]?.message ?? result.message));
      return;
    }
    toast.success(enabled ? t('scheduleOn', { time: nextTime }) : t('scheduleOff'));
    setTime(null);
    await mutate();
  }

  const currentTime = time ?? data?.autoSend.time ?? '16:00';
  return (
    <section className="space-y-3 rounded-2xl border bg-card p-4" aria-labelledby="site-sheet-title" data-testid="site-sheet-card">
      <h2 id="site-sheet-title" className="inline-flex items-center gap-2 text-base font-semibold">
        <ClipboardListIcon className="size-4 text-muted-foreground" aria-hidden />
        {t('title')}
      </h2>
      <p className="text-sm text-muted-foreground">{t('description')}</p>
      <p className="text-sm">{data?.siteLead ? t('siteLead', { name: data.siteLead.name, phone: data.siteLead.phone ?? '—' }) : t('noSiteLead')}</p>
      {locked ? null : <MissingInfo missing={data?.missing} t={t} />}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" className="min-h-11" asChild>
          <a href={`/api/projects/${projectId}/site-sheet/pdf`} target="_blank" rel="noopener noreferrer" data-testid="site-sheet-preview">
            <EyeIcon className="size-4" aria-hidden />
            {t('preview')}
          </a>
        </Button>
        {canSend ? (
          <Button type="button" className="min-h-11" onClick={() => { void mutate(); setSendOpen(true); }} data-testid="site-sheet-send">
            <SendIcon className="size-4" aria-hidden />
            {t('send')}
          </Button>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-3 border-t pt-3">
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <Switch checked={Boolean(data?.autoSend.enabled)} disabled={!canSchedule || busy || !data} onCheckedChange={(on) => void saveSchedule(on, currentTime)} data-testid="site-sheet-auto" />
          {t('autoSend')}
        </label>
        <Label htmlFor="site-sheet-time" className="text-sm font-normal text-muted-foreground">
          {t('at')}
        </Label>
        <Input id="site-sheet-time" type="time" className="h-10 w-28" value={currentTime} disabled={!canSchedule || busy} onChange={(event) => setTime(event.target.value)} />
        {time !== null && time !== data?.autoSend.time && data?.autoSend.enabled ? (
          <Button type="button" size="sm" className="min-h-10" disabled={busy} onClick={() => void saveSchedule(true, currentTime)}>
            {t('saveTime')}
          </Button>
        ) : null}
      </div>
      <p className="text-xs text-muted-foreground">
        {data?.autoSend.enabled ? (data.startDate ? t('autoHint', { time: data.autoSend.time }) : t('autoNoStart')) : t('autoOffHint')}
        {data?.autoSend.enabled && !data.siteLead?.email ? ` ${t('autoNoLead')}` : ''}
      </p>
      {/* Browser re-test 22 Dec 2026: the card says when the scheduled send went out. */}
      {data?.autoSend.sentFor ? (
        <p className="text-xs text-emerald-800 dark:text-emerald-200" data-testid="site-sheet-auto-sent">
          {t('autoSentFor', { date: data.autoSend.sentFor.slice(0, 10).split('-').reverse().join('/') })}
        </p>
      ) : null}
      {sendOpen ? <SiteSheetSendDialog projectId={projectId} open={sendOpen} onOpenChange={setSendOpen} missing={data?.missing} t={t} locale={locale} /> : null}
    </section>
  );
}

/** Client report 24 Dec 2026 P2-18: phones or address missing on the sheet, said before it leaves (never blocks). */
function MissingInfo({ missing, t }: { missing: SiteSheetInfo['missing']; t: (key: string, vars?: Record<string, string | number>) => string }) {
  if (!missing || (!missing.address && missing.phones.length === 0)) return null;
  return (
    <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950/30 dark:text-amber-100" role="status" data-testid="site-sheet-missing">
      <p className="font-medium">{t('missingTitle')}</p>
      <ul className="list-disc pl-5">
        {missing.address ? <li>{t('missingAddress')}</li> : null}
        {missing.phones.length ? <li>{t('missingPhones', { names: missing.phones.join(', ') })}</li> : null}
      </ul>
      <p className="mt-1 text-xs">{t('missingHint')}</p>
    </div>
  );
}

function SiteSheetSendDialog({ projectId, open, onOpenChange, missing, t, locale }: { projectId: string; open: boolean; onOpenChange: (open: boolean) => void; missing: SiteSheetInfo['missing']; t: (key: string, vars?: Record<string, string | number>) => string; locale: 'en' | 'fr' }) {
  const { prefill } = useSendPrefill('site_sheet', projectId, open);
  const [recipients, setRecipients] = useState<SendRecipients>({ to: '', cc: [] });
  const [edited, setEdited] = useState(false);
  const [applied, setApplied] = useState<typeof prefill>(null);
  if (prefill && prefill !== applied) {
    setApplied(prefill);
    if (!edited) setRecipients({ to: prefill.to, cc: prefill.cc });
  }
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  async function send() {
    const check = checkRecipients(recipients);
    if (!check.ok) {
      setErrors({ [check.field]: translate(locale, check.messageKey, { email: check.email ?? '' }) });
      return;
    }
    setBusy(true);
    const result = await sendBusinessRequest(`/api/projects/${projectId}/site-sheet/send`, 'POST', { to: check.value.to, cc: check.value.cc, message: message || null });
    setBusy(false);
    if (!result.ok) {
      setErrors({ ...apiFieldErrors(locale, result.errors), general: apiMessageText(locale, result.message) });
      return;
    }
    toast.success(t('sent'));
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl" data-testid="site-sheet-send-dialog">
        <DialogHeader>
          <DialogTitle>{t('sendTitle')}</DialogTitle>
          <DialogDescription>{t('sendDescription')}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <MissingInfo missing={missing} t={t} />
          <RecipientsField
            value={recipients}
            onChange={(next) => {
              setEdited(true);
              setRecipients(next);
            }}
            suggestions={prefill?.suggestions ?? []}
            disabled={busy}
            testId="site-sheet-recipients"
          />
          {errors.to || errors.cc ? <p className="text-sm text-rose-700">{errors.to || errors.cc}</p> : null}
          <div className="space-y-1.5">
            <Label htmlFor="site-sheet-message">{t('message')}</Label>
            <Textarea id="site-sheet-message" rows={4} value={message} maxLength={10000} placeholder={t('messagePlaceholder')} onChange={(event) => setMessage(event.target.value)} />
          </div>
          {errors.general && !errors.to && !errors.cc ? <p className="text-sm text-rose-700">{errors.general}</p> : null}
          <SendHistoryPanel docType="site_sheet" docId={projectId} />
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            {t('cancel')}
          </Button>
          <Button type="button" onClick={() => void send()} disabled={busy} data-testid="site-sheet-send-confirm">
            {busy ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <SendIcon className="size-4" aria-hidden />}
            {t('sendConfirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
