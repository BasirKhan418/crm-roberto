'use client';

import { useState, type FormEvent } from 'react';

import { CopyIcon, Loader2Icon, PlusIcon, XIcon } from 'lucide-react';
import { toast } from 'sonner';

import { StateDialog } from '@/components/materials/StateDialog';
import { useCompletionT } from '@/components/projects/completion/completion-shared';
import { Button } from '@/components/ui/button';
import { DialogFooter } from '@/components/ui/dialog';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { apiFieldErrors, apiMessageText } from '@/hooks/business-query';
import { completionApi, type CompletionReport } from '@/hooks/useCompletionReports';
import { INVOICE_RECIPIENTS_MAX } from '@/lib/construction/constants';
import type { TranslationLocale } from '@/lib/i18n/messages';
import { COMPLETION_MESSAGE_MAX, sendRemoteSchema } from '@/validators/completion-report.schema';

/**
 * M07/F4: "Send for remote signature" (completion:manage). Recipients (none = the client's email, decided by the API),
 * optional message; the signing link is returned ONCE by the API and shown with a copy button.
 */
export function CompletionSendRemoteDialog({
  open,
  onOpenChange,
  projectId,
  report,
  locale,
  onSent,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  report: CompletionReport;
  locale: TranslationLocale;
  onSent: () => Promise<unknown> | void;
}) {
  const t = useCompletionT(locale);
  const [recipients, setRecipients] = useState<string[]>(report.sentTo);
  const [draft, setDraft] = useState('');
  const [message, setMessage] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [link, setLink] = useState<{ url: string; emailSent: boolean } | null>(null);

  function addRecipient() {
    const value = draft.trim().toLowerCase();
    if (!value) return;
    const check = sendRemoteSchema.shape.recipients.safeParse([value]);
    if (!check.success) {
      setErrors({ draft: apiMessageText(locale, check.error.issues[0]?.message) });
      return;
    }
    setErrors({});
    if (!recipients.includes(value)) setRecipients([...recipients, value]);
    setDraft('');
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setErrors({});
    setFormError(null);
    const pending = draft.trim().toLowerCase();
    const list = pending && !recipients.includes(pending) ? [...recipients, pending] : recipients;
    const check = sendRemoteSchema.safeParse({ ...(list.length ? { recipients: list } : {}), message });
    if (!check.success) {
      const next: Record<string, string> = {};
      for (const issue of check.error.issues) {
        const field = issue.path[0] === 'recipients' ? 'draft' : String(issue.path[0] ?? '');
        if (!next[field]) next[field] = apiMessageText(locale, issue.message);
      }
      setErrors(next);
      return;
    }
    setSending(true);
    const result = await completionApi.sendRemote(projectId, report._id, check.data);
    setSending(false);
    if (!result.ok) {
      const fields = apiFieldErrors(locale, result.errors);
      const mapped = Object.fromEntries(Object.entries(fields).map(([key, value]) => [key.startsWith('recipients') ? 'draft' : key, value]));
      setErrors(mapped);
      if (Object.keys(mapped).length === 0) setFormError(apiMessageText(locale, result.message));
      return;
    }
    setRecipients(list);
    setDraft('');
    setLink({ url: result.data.link, emailSent: result.data.emailSent });
    toast.success(result.data.emailSent ? t('send.sent') : t('send.sentNoEmail'));
    await onSent();
  }

  async function copy() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link.url);
      toast.success(t('send.copied'));
    } catch {
      toast.error(t('send.copyFailed'));
    }
  }

  return (
    <StateDialog open={open} onOpenChange={onOpenChange} title={t('send.title')} description={t('send.description')} testId="completion-send-dialog" className="sm:max-w-lg">
      {link ? (
        <div className="space-y-3">
          <p className="text-sm">{link.emailSent ? t('send.sent') : t('send.sentNoEmail')}</p>
          <div className="space-y-1">
            <Label htmlFor="completion-send-link">{t('send.link')}</Label>
            <Input id="completion-send-link" readOnly value={link.url} onFocus={(event) => event.target.select()} data-testid="completion-remote-link" />
            <p className="text-xs text-muted-foreground">{t('send.linkOnce')}</p>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" className="min-h-11 md:min-h-9" onClick={() => void copy()} data-testid="completion-remote-copy">
              <CopyIcon className="size-4" aria-hidden />
              {t('send.copy')}
            </Button>
            <Button type="button" className="min-h-11 md:min-h-9" onClick={() => onOpenChange(false)}>
              {t('close')}
            </Button>
          </DialogFooter>
        </div>
      ) : (
        <form className="space-y-4" onSubmit={submit} noValidate>
          <div className="space-y-1">
            <Label htmlFor="completion-send-recipient">{t('send.recipient')}</Label>
            <div className="flex gap-2">
              <Input
                id="completion-send-recipient"
                type="email"
                inputMode="email"
                autoComplete="email"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    addRecipient();
                  }
                }}
                aria-invalid={errors.draft ? true : undefined}
                aria-describedby={errors.draft ? 'completion-send-recipient-error completion-send-recipient-hint' : 'completion-send-recipient-hint'}
                data-testid="completion-send-recipient"
              />
              <Button type="button" variant="outline" className="min-h-11 shrink-0 md:min-h-9" onClick={addRecipient} disabled={recipients.length >= INVOICE_RECIPIENTS_MAX} data-testid="completion-send-add">
                <PlusIcon className="size-4" aria-hidden />
                {t('send.add')}
              </Button>
            </div>
            <p id="completion-send-recipient-hint" className="text-xs text-muted-foreground">
              {t('send.recipientHint', { max: INVOICE_RECIPIENTS_MAX })}
            </p>
            {errors.draft ? (
              <p id="completion-send-recipient-error" className="text-sm text-destructive">
                {errors.draft}
              </p>
            ) : null}
          </div>
          {recipients.length ? (
            <ul className="flex flex-wrap gap-2" aria-label={t('send.recipients')} data-testid="completion-send-recipients">
              {recipients.map((email) => (
                <li key={email} className="inline-flex max-w-full items-center gap-1 rounded-full border bg-muted px-2 py-0.5 text-sm">
                  <span className="truncate">{email}</span>
                  <button type="button" className="inline-flex min-h-8 min-w-8 items-center justify-center rounded-full hover:bg-background" onClick={() => setRecipients(recipients.filter((value) => value !== email))}>
                    <XIcon className="size-3.5" aria-hidden />
                    <span className="sr-only">{t('send.removeRecipient', { email })}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">{t('send.defaultRecipient')}</p>
          )}
          <div className="space-y-1">
            <Label htmlFor="completion-send-message">{t('send.message')}</Label>
            <Textarea id="completion-send-message" rows={3} maxLength={COMPLETION_MESSAGE_MAX} value={message} onChange={(event) => setMessage(event.target.value)} data-testid="completion-send-message" />
            {errors.message ? <p className="text-sm text-destructive">{errors.message}</p> : null}
          </div>
          {formError ? <ErrorMessage message={formError} /> : null}
          <DialogFooter>
            <Button type="button" variant="outline" className="min-h-11 md:min-h-9" onClick={() => onOpenChange(false)} data-testid="completion-send-cancel">
              {t('cancel')}
            </Button>
            <Button type="submit" className="min-h-11 md:min-h-9" disabled={sending} data-testid="completion-send-submit">
              {sending ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
              {t('send.submit')}
            </Button>
          </DialogFooter>
        </form>
      )}
    </StateDialog>
  );
}
