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
import { RecipientsField } from '@/components/send/RecipientsField';
import { SendHistoryPanel, useSendPrefill } from '@/components/send/SendHistoryPanel';
import { translate } from '@/lib/i18n/messages';
import { checkRecipients, type SendRecipients } from '@/lib/send/recipients';
import { useAmendmentUiText } from '@/components/projects/amendments/amendment-shared';
import { sendAmendmentSchema } from '@/validators/amendment.schema';

/**
 * M07/F2: "Send to the customer" dialog: recipients (several emails, comma separated; empty = the client's
 * email, decided by the server), optional message, validity date. POST …/send allocates the number, renders the PDF
 * and emails the secure link. The trigger gets the focus back on close (DialogTrigger).
 */
export function AmendmentSendDialog({ projectId, amendment, disabled, onSent }: { projectId: string; amendment: AmendmentView; disabled: boolean; onSent: (item: AmendmentView) => void }) {
  const { locale } = useLocale();
  const t = useAmendmentUiText(locale);
  const [open, setOpen] = useState(false);
  // Client spec 21 Dec 2026 §1.3 (G3): 1 main recipient (signs) + unlimited Cc (PDF only), pre-filled.
  const [recipients, setRecipients] = useState<SendRecipients>({ to: '', cc: [] });
  const [recipientsEdited, setRecipientsEdited] = useState(false);
  const { prefill } = useSendPrefill('amendment', amendment._id, open);
  const [appliedPrefill, setAppliedPrefill] = useState<typeof prefill>(null);
  if (prefill && prefill !== appliedPrefill) {
    setAppliedPrefill(prefill);
    if (!recipientsEdited && prefill.to) setRecipients({ to: prefill.to, cc: prefill.cc });
  }
  const [message, setMessage] = useState('');
  const [validUntil, setValidUntil] = useState(amendment.validUntil ?? '');
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  async function submit() {
    setError(null);
    // An empty main recipient = the client's e-mail, decided by the server (as before).
    const checked = recipients.to ? checkRecipients(recipients) : null;
    if (checked && !checked.ok) {
      setError(translate(locale, checked.messageKey, { email: checked.email ?? '' }));
      return;
    }
    const body = {
      ...(checked?.ok ? { recipients: [checked.value.to], cc: checked.value.cc } : {}),
      message: message.trim() || null,
      validUntil: validUntil || null,
    };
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
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg" data-testid="amendment-send-dialog">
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
          <RecipientsField
            value={recipients}
            onChange={(next) => {
              setRecipientsEdited(true);
              setRecipients(next);
            }}
            suggestions={appliedPrefill?.suggestions ?? []}
            canSign
            disabled={sending}
            testId="amendment-send-recipients"
          />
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
        <SendHistoryPanel docType="amendment" docId={amendment._id} className="border-t pt-3" />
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
