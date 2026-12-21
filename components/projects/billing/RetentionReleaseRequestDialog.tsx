'use client';

/**
 * Client spec 21 Dec 2026 §4.1: « Demander la libération » — a pre-filled e-mail to the client (shared send: one
 * main recipient + Cc, history) asking to release the retenue de garantie once its period after the PV de réception
 * has run. The e-mail only asks: releasing the retention in ROBY-HUB stays the separate « Libérer la retenue » action.
 */
import { useState } from 'react';

import { Loader2Icon, SendIcon } from 'lucide-react';
import { toast } from 'sonner';

import { RecipientsField } from '@/components/send/RecipientsField';
import { SendHistoryPanel, useSendPrefill } from '@/components/send/SendHistoryPanel';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { apiFieldErrors, apiMessageText } from '@/hooks/business-query';
import { requestRetentionRelease } from '@/hooks/useProjectBilling';
import { formatDay } from '@/lib/business-center/format';
import { formatCents, type UiLocale } from '@/lib/construction/billing-ui';
import { translate } from '@/lib/i18n/messages';
import { checkRecipients, type SendRecipients } from '@/lib/send/recipients';

export function RetentionReleaseRequestDialog({
  open,
  onOpenChange,
  projectId,
  projectName,
  amount,
  receptionDate,
  months,
  locale,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  projectName: string;
  amount: number;
  receptionDate: string | null;
  months: number | null;
  locale: UiLocale;
}) {
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `billing.ui.retention.request.${key}`, vars);
  const { prefill } = useSendPrefill('retention_release', projectId, open);
  const [recipients, setRecipients] = useState<SendRecipients>({ to: '', cc: [] });
  const [edited, setEdited] = useState(false);
  const [applied, setApplied] = useState<typeof prefill>(null);
  if (prefill && prefill !== applied) {
    setApplied(prefill);
    if (!edited) setRecipients({ to: prefill.to, cc: prefill.cc });
  }
  const [subject, setSubject] = useState(() => t('subjectDefault', { project: projectName }));
  const [message, setMessage] = useState(() =>
    (receptionDate && months !== null
      ? t('messageWithReception', { project: projectName, amount: formatCents(locale, amount), pvDate: formatDay(locale, receptionDate), months })
      : t('messageDefault', { project: projectName, amount: formatCents(locale, amount) })
    ).replace(/\\n/g, '\n')
  );
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  async function send() {
    const check = checkRecipients(recipients);
    if (!check.ok) {
      setErrors({ [check.field]: translate(locale, check.messageKey, { email: check.email ?? '' }) });
      return;
    }
    if (!subject.trim()) return setErrors({ subject: t('subjectRequired') });
    if (!message.trim()) return setErrors({ message: t('messageRequired') });
    setBusy(true);
    setErrors({});
    const result = await requestRetentionRelease(projectId, { to: check.value.to, cc: check.value.cc, subject: subject.trim(), message: message.trim() });
    setBusy(false);
    if (!result.ok) {
      setErrors({ ...apiFieldErrors(locale, result.errors), general: apiMessageText(locale, result.message) });
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('sent'));
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (busy ? undefined : onOpenChange(next))}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-2xl" data-testid="retention-request-dialog">
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
          <DialogDescription>{t('description')}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <RecipientsField
            value={recipients}
            onChange={(next) => {
              setEdited(true);
              setRecipients(next);
            }}
            suggestions={prefill?.suggestions ?? []}
            disabled={busy}
            testId="retention-request-recipients"
          />
          {errors.to || errors.cc ? <p className="text-sm text-rose-700 dark:text-rose-300">{errors.to || errors.cc}</p> : null}
          <div className="space-y-1.5">
            <Label htmlFor="retention-request-subject">{t('subject')}</Label>
            <Input id="retention-request-subject" value={subject} maxLength={300} onChange={(event) => setSubject(event.target.value)} data-testid="retention-request-subject" />
            {errors.subject ? <p className="text-xs text-rose-700 dark:text-rose-300">{errors.subject}</p> : null}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="retention-request-message">{t('message')}</Label>
            <Textarea id="retention-request-message" rows={8} value={message} maxLength={10000} onChange={(event) => setMessage(event.target.value)} data-testid="retention-request-message" />
            {errors.message ? <p className="text-xs text-rose-700 dark:text-rose-300">{errors.message}</p> : null}
          </div>
          {errors.general && !errors.to && !errors.cc ? <p className="text-sm text-rose-700 dark:text-rose-300">{errors.general}</p> : null}
          <SendHistoryPanel docType="retention_release" docId={projectId} />
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            {t('cancel')}
          </Button>
          <Button type="button" onClick={() => void send()} disabled={busy} data-testid="retention-request-send">
            {busy ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <SendIcon className="size-4" aria-hidden />}
            {t('send')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
