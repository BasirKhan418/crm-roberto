'use client';

import { SendIcon } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';

import { claimText } from '@/components/garage/claims/claim-ui';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { apiFieldErrors, apiMessageText } from '@/hooks/business-query';
import { sendClaimDocuments, type ClaimDocumentItem, type ClaimItem, type ClaimSendBody } from '@/hooks/useClaims';
import { PORTAL_CLAIM_DEFAULT_DAYS } from '@/lib/garage/portal';

const EXPIRY_DAYS = [3, 7, 14, 30] as const;
type Recipient = ClaimSendBody['recipient'];

const emailOf = (claim: ClaimItem, recipient: Recipient) => (recipient === 'insurer' ? claim.insurerEmail : recipient === 'expert' ? claim.expertEmail : null) ?? '';

/**
 * Garage sector (§9): send documents of a claim to the insurer, the expert or another address. Each document is a
 * secure expiring link; small files can also be attached. The send is recorded in the claim's history.
 */
export function ClaimSendDialog({ claim, documents, onSent }: { claim: ClaimItem; documents: ClaimDocumentItem[]; onSent: () => void }) {
  const { locale } = useLocale();
  const t = claimText(locale);
  const [open, setOpen] = useState(false);
  const initialRecipient: Recipient = claim.insurer ? 'insurer' : claim.expert ? 'expert' : 'other';
  const [recipient, setRecipient] = useState<Recipient>(initialRecipient);
  const [to, setTo] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [message, setMessage] = useState('');
  // Garage report 18 Dec 2026 (RG10): same default duration as « Nouveau lien » (PORTAL_CLAIM_DEFAULT_DAYS).
  const [days, setDays] = useState<number>(PORTAL_CLAIM_DEFAULT_DAYS);
  const [attach, setAttach] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);

  function reset() {
    setRecipient(initialRecipient);
    setTo(emailOf(claim, initialRecipient));
    setSelected(documents.map((document) => document._id));
    setMessage('');
    setDays(PORTAL_CLAIM_DEFAULT_DAYS);
    setAttach(false);
    setErrors({});
  }

  function chooseRecipient(next: Recipient) {
    setRecipient(next);
    setTo(emailOf(claim, next));
  }

  async function submit() {
    setSending(true);
    const result = await sendClaimDocuments(claim._id, {
      recipient,
      to: to.split(/[,;\s]+/).filter(Boolean),
      documentIds: selected,
      message: message.trim() || null,
      expiresInHours: days * 24,
      attach,
      locale: locale === 'en' ? 'en' : 'fr',
    });
    setSending(false);
    if (!result.ok) {
      setErrors(apiFieldErrors(locale, result.errors));
      toast.error(apiMessageText(locale, result.errors?.[0]?.message ?? result.message));
      return;
    }
    toast.success(t('send.sent', { count: result.data.sent.recipients }));
    if (attach && !result.data.sent.attached) toast.warning(t('send.linksOnly'));
    setOpen(false);
    onSent();
  }

  const errorFor = (field: string) => Object.entries(errors).find(([key]) => key === field || key.startsWith(`${field}.`))?.[1];
  const missingEmail = recipient !== 'other' && !emailOf(claim, recipient);

  return (
    <>
      <Button
        type="button"
        variant="outline"
        className="min-h-10"
        disabled={documents.length === 0}
        title={documents.length === 0 ? t('send.noDocuments') : undefined}
        onClick={() => {
          reset();
          setOpen(true);
        }}
        data-testid="claim-send-open"
      >
        <SendIcon className="size-4" aria-hidden />
        {t('send.open')}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t('send.title')}</DialogTitle>
            <DialogDescription>{claim.number}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="claim-send-recipient">{t('send.recipient')}</Label>
                <Select value={recipient} onValueChange={(value) => chooseRecipient(value as Recipient)}>
                  <SelectTrigger id="claim-send-recipient" className="min-h-10">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(['insurer', 'expert', 'other'] as const).map((value) => (
                      <SelectItem key={value} value={value} disabled={(value === 'insurer' && !claim.insurer) || (value === 'expert' && !claim.expert)}>
                        {t(`send.recipients.${value}`)}
                        {value === 'insurer' && claim.insurer ? ` · ${claim.insurer.name}` : value === 'expert' && claim.expert ? ` · ${claim.expert.name}` : ''}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="claim-send-expiry">{t('send.expires')}</Label>
                <Select value={String(days)} onValueChange={(value) => setDays(Number(value))}>
                  <SelectTrigger id="claim-send-expiry" className="min-h-10">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {EXPIRY_DAYS.map((value) => (
                      <SelectItem key={value} value={String(value)}>
                        {t('send.expiresDays', { count: value })}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="claim-send-to">{t('send.to')}</Label>
              <Input id="claim-send-to" type="text" inputMode="email" autoComplete="email" value={to} onChange={(event) => setTo(event.target.value)} aria-invalid={Boolean(errorFor('to'))} aria-describedby="claim-send-to-hint" className="min-h-10" />
              <p id="claim-send-to-hint" className="text-xs text-muted-foreground">
                {errorFor('to') ?? (missingEmail ? t('send.noEmail') : t('send.toHint'))}
              </p>
            </div>
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">{t('send.documents')}</legend>
              <ul className="max-h-48 space-y-1.5 overflow-y-auto rounded-lg border p-2">
                {documents.map((document) => (
                  <li key={document._id}>
                    <label className="flex min-h-9 items-center gap-2 text-sm">
                      <Checkbox
                        checked={selected.includes(document._id)}
                        onCheckedChange={(value) => setSelected((current) => (value === true ? [...current, document._id] : current.filter((id) => id !== document._id)))}
                      />
                      <span className="truncate">{document.name}</span>
                      <span className="ml-auto shrink-0 text-xs text-muted-foreground">{t(`documents.kinds.${document.kind}`)}</span>
                    </label>
                  </li>
                ))}
              </ul>
              {errorFor('documentIds') ? <p className="text-xs text-destructive">{errorFor('documentIds')}</p> : null}
            </fieldset>
            <div className="space-y-1.5">
              <Label htmlFor="claim-send-message">{t('send.message')}</Label>
              <Textarea id="claim-send-message" rows={3} maxLength={2000} value={message} onChange={(event) => setMessage(event.target.value)} />
            </div>
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={attach} onCheckedChange={(value) => setAttach(value === true)} />
              {t('send.attach')}
            </label>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              {t('actions.cancel')}
            </Button>
            <Button type="button" disabled={sending || selected.length === 0 || !to.trim()} onClick={() => void submit()} data-testid="claim-send-submit">
              <SendIcon className="size-4" aria-hidden />
              {t('send.submit')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
