'use client';

import { useState } from 'react';

import { Loader2Icon, SendIcon } from 'lucide-react';
import { toast } from 'sonner';

import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { apiFieldErrors, apiMessageText } from '@/hooks/business-query';
import { sendAmendment, type AmendmentView } from '@/hooks/useProjectAmendments';
import { parseRecipients } from '@/lib/construction/ui-amendments';
import { translate } from '@/lib/i18n/messages';
import { sendAmendmentSchema } from '@/validators/amendment.schema';

/**
 * M07/F2 (agent A): "Send to the customer" dialog: recipients (several emails, comma separated; empty = the client's
 * email, decided by the server), optional message, validity date. POST …/send allocates the number, renders the PDF
 * and emails the secure link. The trigger gets the focus back on close (DialogTrigger).
 */
export function AmendmentSendDialog({ projectId, amendment, disabled, onSent }: { projectId: string; amendment: AmendmentView; disabled: boolean; onSent: (item: AmendmentView) => void }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `amendments.ui.${key}`, vars);
  const [open, setOpen] = useState(false);
  const [recipients, setRecipients] = useState('');
  const [message, setMessage] = useState('');
  const [validUntil, setValidUntil] = useState(amendment.validUntil ?? '');
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  async function submit() {
    setError(null);
    const parsedRecipients = parseRecipients(recipients);
    if (!parsedRecipients.ok) {
      setError(`${t('invalidRecipients')} ${parsedRecipients.invalid.join(', ')}`);
      return;
    }
    const body = { ...(parsedRecipients.emails.length > 0 ? { recipients: parsedRecipients.emails } : {}), message: message.trim() || null, validUntil: validUntil || null };
    const parsed = sendAmendmentSchema.safeParse(body);
    if (!parsed.success) {
      setError(apiMessageText(locale, parsed.error.issues[0]?.message));
      return;
    }
    setSending(true);
    const result = await sendAmendment(projectId, amendment._id, body);
    setSending(false);
    if (!result.ok) {
      setError(Object.values(apiFieldErrors(locale, result.errors))[0] ?? apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('sent'));
    setOpen(false);
    onSent(result.data.item);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setError(null);
      }}
    >
      <DialogTrigger asChild>
        <Button type="button" className="min-h-11" disabled={disabled} data-testid="amendment-send-open">
          <SendIcon className="size-4" aria-hidden />
          {t('send')}
        </Button>
      </DialogTrigger>
      <DialogContent data-testid="amendment-send-dialog">
        <DialogHeader>
          <DialogTitle>{t('sendTitle')}</DialogTitle>
          <DialogDescription>{t('sendDescription')}</DialogDescription>
        </DialogHeader>
        <form
          id="amendment-send-form"
          className="space-y-3"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="amendment-send-recipients">{t('recipients')}</Label>
            <Input id="amendment-send-recipients" className="min-h-11" type="text" inputMode="email" autoComplete="off" value={recipients} onChange={(event) => setRecipients(event.target.value)} aria-describedby="amendment-send-recipients-hint" data-testid="amendment-send-recipients" />
            <p id="amendment-send-recipients-hint" className="text-xs text-muted-foreground">
              {t('recipientsHint')}
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="amendment-send-valid-until">{t('validUntil')}</Label>
            <Input id="amendment-send-valid-until" className="min-h-11" type="date" value={validUntil} onChange={(event) => setValidUntil(event.target.value)} data-testid="amendment-send-valid-until" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="amendment-send-message">{t('message')}</Label>
            <Textarea id="amendment-send-message" rows={3} maxLength={2000} value={message} onChange={(event) => setMessage(event.target.value)} data-testid="amendment-send-message" />
          </div>
          {error ? (
            <p className="text-sm text-destructive" role="alert" data-testid="amendment-send-error">
              {error}
            </p>
          ) : null}
        </form>
        <DialogFooter>
          <Button type="button" variant="outline" className="min-h-11" onClick={() => setOpen(false)} data-testid="amendment-send-cancel">
            {t('cancel')}
          </Button>
          <Button type="submit" form="amendment-send-form" className="min-h-11" disabled={sending} data-testid="amendment-send-confirm">
            {sending ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
            {sending ? t('sending') : t('sendConfirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
