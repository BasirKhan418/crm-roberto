'use client';

import { useCallback, useRef, useState } from 'react';

import Link from 'next/link';

import { AlertTriangleIcon, CheckIcon, CopyIcon, Loader2Icon, SendIcon } from 'lucide-react';
import { toast } from 'sonner';

import { useQuoteSendCheck, useSendTemplatePreview, type SendTemplatePreview } from '@/hooks/useSendTemplatePreview';
import { COMPANY_PROFILE_PATH } from '@/lib/quotes/company-info';
import { resolveTranslatedError, translate } from '@/lib/i18n/messages';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { RecipientsField, type RecipientsFieldHandle } from '@/components/send/RecipientsField';
import { SendHistoryPanel, useSendHistory, useSendPrefill } from '@/components/send/SendHistoryPanel';
import { SEND_WINDOW_CLASS } from '@/components/send/send-window';
import { checkRecipients, type SendRecipients } from '@/lib/send/recipients';
import { Label } from '@/components/ui/label';
import { localizeServerMessage } from "@/lib/i18n/client-locale";
import { companyText } from '@/lib/i18n/company-text';
import { cn } from '@/lib/utils';

type Locale = 'en' | 'fr';
type QuoteStatus = 'draft' | 'sent' | 'accepted' | 'refused' | 'rejected';

interface SendQuoteModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  quoteId: string;
  quoteNumber: string;
  clientEmail: string | null | undefined;
  clientName: string | null | undefined;
  companyName: string | null | undefined;
  quoteStatus: QuoteStatus;
  initialSignUrl?: string | null;
  initialSubject?: string | null;
  initialMessage?: string | null;
  locale: Locale;
  onSent?: () => void;
}

const translations = {
  en: {
    title: 'Send quote by email',
    description: 'Send this quote as a PDF attachment to your client.',
    successTitle: 'Quote email sent',
    successDescription: 'The quote was sent to your client with its signing link.',
    resendSuccessDescription: 'The signing link was sent again to your client.',
    emailLabel: 'Client email',
    emailPlaceholder: 'client@example.com',
    subjectLabel: 'Subject',
    messageLabel: 'Message',
    cancel: 'Cancel',
    close: 'Close',
    sendForSigning: 'Send for signing',
    resendSigningLink: 'Resend signing link',
    send: 'Send to client',
    sending: 'Sending...',
    success: 'Quote sent successfully',
    emailSentWithLink: 'Email sent. Signing link ready to share:',
    copyLink: 'Copy link',
    copied: 'Copied',
    error: 'Failed to send quote',
    emailRequired: 'Client email is required',
    companyInfoTitle: 'Your company details are incomplete',
    companyInfoBody: (fields: string) => `The quote will show these details empty: ${fields}. A quote without the company address and VAT number is not compliant.`,
    companyInfoFields: { phone: 'phone', address: 'address', vatNumber: 'VAT number' },
    companyInfoLink: 'Complete the company profile',
    defaultSubject: (quoteNumber: string, topic?: string | null) => (topic ? `Quote ${quoteNumber} – ${topic}` : `Quote ${quoteNumber} - Please review and sign`),
    defaultMessage: (quoteNumber: string, clientName?: string | null, senderCompany?: string | null, topic?: string | null, senderName?: string | null) => {
      const greeting = clientName ? `Hello ${clientName},` : 'Hello,';
      const signOff = ['Best regards,', senderName, senderCompany].filter(Boolean).join('\n');
      const about = topic ? ` for ${topic}` : '';
      return `${greeting}\n\nPlease find our quote ${quoteNumber}${about} attached.\n\nYou can review it and sign it online with the button below.\n\nFeel free to contact us with any question.\n\n${signOff}`;
    },
  },
  fr: {
    title: 'Envoyer le devis par e-mail',
    description: 'Envoyer ce devis en pi\u00e8ce jointe PDF au client.',
    successTitle: 'E-mail du devis envoy\u00e9',
    successDescription: 'Le devis a \u00e9t\u00e9 envoy\u00e9 \u00e0 votre client avec son lien de signature.',
    resendSuccessDescription: 'Le lien de signature a \u00e9t\u00e9 renvoy\u00e9 \u00e0 votre client.',
    emailLabel: 'E-mail du client',
    emailPlaceholder: 'client@exemple.com',
    subjectLabel: 'Objet',
    messageLabel: 'Message',
    cancel: 'Annuler',
    close: 'Fermer',
    sendForSigning: 'Envoyer pour signature',
    resendSigningLink: 'Renvoyer le lien de signature',
    send: 'Envoyer au client',
    sending: 'Envoi en cours...',
    success: 'Devis envoy\u00e9 avec succ\u00e8s',
    emailSentWithLink: 'E-mail envoy\u00e9. Lien de signature pr\u00eat \u00e0 partager\u00a0:',
    copyLink: 'Copier le lien',
    copied: 'Copi\u00e9',
    error: "Impossible d'envoyer le devis",
    emailRequired: "L'e-mail du client est requis",
    companyInfoTitle: 'Les informations de votre entreprise sont incomplètes',
    companyInfoBody: (fields: string) => `Le devis affichera ces informations vides : ${fields}. Un devis sans adresse ni numéro de TVA de l’entreprise n’est pas conforme.`,
    companyInfoFields: { phone: 'téléphone', address: 'adresse', vatNumber: 'numéro de TVA' },
    companyInfoLink: 'Compléter le profil d’entreprise',
    defaultSubject: (quoteNumber: string, topic?: string | null) => (topic ? `Devis ${quoteNumber} \u2013 ${topic}` : `Devis ${quoteNumber} - Merci de v\u00e9rifier et signer`),
    defaultMessage: (quoteNumber: string, clientName?: string | null, senderCompany?: string | null, topic?: string | null, senderName?: string | null) => {
      const greeting = clientName ? `Bonjour ${clientName},` : 'Bonjour,';
      const signOff = ['Bien cordialement,', senderName, senderCompany].filter(Boolean).join('\n');
      const about = topic ? ` pour ${topic}` : '';
      return `${greeting}\n\nVeuillez trouver ci-joint notre devis ${quoteNumber}${about}.\n\nVous pouvez le consulter et le signer en ligne avec le bouton ci-dessous.\n\nN'h\u00e9sitez pas \u00e0 nous contacter pour toute question.\n\n${signOff}`;
    },
  },
};

function CopyLinkButton({ signUrl, copyLabel, copiedLabel }: { signUrl: string; copyLabel: string; copiedLabel: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(signUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // fallback: select the input
    }
  }, [signUrl]);

  return (
    <button
      type="button"
      onClick={handleCopy}
      className="shrink-0 rounded-md border border-input bg-muted px-2.5 py-1.5 text-xs font-medium text-foreground transition hover:bg-accent"
    >
      {copied ? <CheckIcon className="size-3.5" /> : <CopyIcon className="size-3.5" />}
      <span className="sr-only">{copied ? copiedLabel : copyLabel}</span>
    </button>
  );
}

export default function SendQuoteModal({
  open,
  onOpenChange,
  quoteId,
  quoteNumber,
  clientEmail,
  clientName,
  companyName,
  quoteStatus,
  initialSignUrl,
  initialSubject,
  initialMessage,
  locale,
  onSent,
}: SendQuoteModalProps) {
  const t = companyText(translations[locale], locale);

  // v3 I25: subject and manager's name come with the send check (GET /send); the defaults are rebuilt once it loads.
  const check = useQuoteSendCheck(quoteId, locale, open);
  const topic = check?.quoteSubject ?? null;
  const senderName = check?.senderName ?? null;
  const getInitialSubject = useCallback(
    () => initialSubject?.trim() || t.defaultSubject(quoteNumber, topic),
    [initialSubject, t, quoteNumber, topic]
  );

  const getInitialMessage = useCallback(
    () => initialMessage?.trim() || t.defaultMessage(quoteNumber, clientName, companyName, topic, senderName),
    [initialMessage, t, quoteNumber, clientName, companyName, topic, senderName]
  );

  // Client spec 21 Dec 2026 §1.3 (G3): 1 main recipient (signs) + unlimited Cc (PDF only), pre-filled.
  const [recipients, setRecipients] = useState<SendRecipients>({ to: (clientEmail || '').trim().toLowerCase(), cc: [] });
  const [recipientsEdited, setRecipientsEdited] = useState(false);
  const { prefill } = useSendPrefill('quote', quoteId, open);
  const [appliedPrefill, setAppliedPrefill] = useState<typeof prefill>(null);
  if (prefill && prefill !== appliedPrefill) {
    setAppliedPrefill(prefill);
    if (!recipientsEdited && prefill.to) setRecipients({ to: prefill.to, cc: prefill.cc });
  }
  const [subject, setSubject] = useState(getInitialSubject);
  const [message, setMessage] = useState(getInitialMessage);
  const [sending, setSending] = useState(false);
  const [signUrl, setSignUrl] = useState<string | null>(initialSignUrl ?? null);
  const [showSuccessState, setShowSuccessState] = useState(false);
  // v3 I25: "renvoyer" only when the quote had already been sent when the dialog opened (not after this send).
  const [wasSent, setWasSent] = useState(quoteStatus === 'sent' || Boolean(initialSignUrl));
  const [appliedCheck, setAppliedCheck] = useState<typeof check>(null);
  // M02/F5: prefill subject / message from the company template (only until the user edits them).
  const [edited, setEdited] = useState(false);
  const [appliedTemplate, setAppliedTemplate] = useState<SendTemplatePreview | null>(null);
  const template = useSendTemplatePreview('quotes', quoteId, locale, open && !initialSubject && !initialMessage);
  // Test report C8: warn before sending while the company phone, address or VAT number is empty.
  const missingCompanyInfo = check?.missingCompanyInfo ?? [];
  const zeroTotal = check?.zeroTotal === true;
  const unpricedLines = check?.unpricedLines ?? 0;
  if (check && check !== appliedCheck) {
    setAppliedCheck(check);
    if (!edited && !appliedTemplate?.subject) setSubject(getInitialSubject());
    if (!edited && !appliedTemplate?.body) setMessage(getInitialMessage());
  }
  if (template && template !== appliedTemplate) {
    setAppliedTemplate(template);
    if (!edited) {
      if (template.subject) setSubject(template.subject);
      if (template.body) setMessage(template.body);
    }
  }


  const handleOpenChange = (nextOpen: boolean) => {
    if (nextOpen) {
      setRecipients(appliedPrefill?.to ? { to: appliedPrefill.to, cc: appliedPrefill.cc } : { to: (clientEmail || '').trim().toLowerCase(), cc: [] });
      setRecipientsEdited(false);
      setSubject(appliedTemplate?.subject || getInitialSubject());
      setMessage(appliedTemplate?.body || getInitialMessage());
      setEdited(false);
      setSignUrl(initialSignUrl ?? null);
      setShowSuccessState(false);
      setWasSent(quoteStatus === 'sent' || Boolean(initialSignUrl));
    }
    onOpenChange(nextOpen);
  };

  const recipientsRef = useRef<RecipientsFieldHandle>(null);
  // Client report 27 Dec 2026: set in the click itself (the disabled state only comes with the next render).
  const inFlight = useRef(false);

  async function handleSend() {
    if (inFlight.current) return;
    // An address typed but not confirmed yet is part of this click.
    const typed = recipientsRef.current?.flush() ?? { ok: true as const, value: recipients };
    if (!typed.ok) {
      toast.error(typed.message);
      return;
    }
    const checked = checkRecipients(typed.value);
    if (!checked.ok) {
      toast.error(checked.messageKey === 'sendDialog.errors.toRequired' ? t.emailRequired : translate(locale, checked.messageKey, { email: checked.email ?? '' }));
      return;
    }

    inFlight.current = true;
    setSending(true);
    try {
      const response = await fetch(`/api/quotes/${quoteId}/send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          recipients: checked.value,
          subject: subject.trim(),
          message: message.trim(),
          locale,
        }),
      });

      const payload = (await response.json()) as { success?: boolean; message?: string; signUrl?: string };

      if (!response.ok || !payload.success) {
        throw new Error(localizeServerMessage(payload.message || t.error));
      }

      setSignUrl(payload.signUrl ?? null);
      setShowSuccessState(true);
      void mutateHistory();
      onSent?.();
      toast.success(t.success);
    } catch (error) {
      toast.error(resolveTranslatedError(locale, error, t.error));
    } finally {
      inFlight.current = false;
      setSending(false);
    }
  }

  const { mutate: mutateHistory } = useSendHistory('quote', quoteId);
  const isResend = wasSent;
  const successDescription = isResend ? t.resendSuccessDescription : t.successDescription;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className={cn(SEND_WINDOW_CLASS, 'flex w-[calc(100vw-1rem)] max-w-lg max-h-[calc(100dvh-1rem-var(--app-safe-area-top)-var(--app-safe-area-bottom))] flex-col gap-2.5 scroll-pb-24 p-3.5 pb-3.5 [&_button[data-slot=button]]:focus-visible:ring-inset [&_input[data-slot=input]]:focus-visible:ring-inset [&_textarea]:focus-visible:ring-inset [&_textarea]:focus-visible:ring-offset-0 sm:max-h-[calc(100dvh-2rem-var(--app-safe-area-top)-var(--app-safe-area-bottom))] sm:p-4 sm:pb-4')}>
        <DialogHeader className="gap-1 pr-8">
          <DialogTitle className="flex items-center gap-2 text-base sm:text-lg">
            <SendIcon className="size-4" />
            {showSuccessState ? t.successTitle : t.title}
          </DialogTitle>
          <DialogDescription className="text-xs sm:text-sm">
            {showSuccessState ? successDescription : t.description}
          </DialogDescription>
        </DialogHeader>

        <div className="relative min-h-0 flex-1 overflow-y-auto px-1 text-sm">
          {showSuccessState ? (
            <div className="space-y-3">
              {signUrl ? (
                <div className="rounded-lg border border-border bg-background p-3">
                  <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">{t.emailSentWithLink}</p>
                  <div className="flex min-w-0 items-center gap-2">
                    <input
                      readOnly
                      value={signUrl}
                      className="min-w-0 flex-1 truncate rounded-md border border-input bg-muted px-2.5 py-1.5 text-xs text-foreground focus:outline-none"
                      onFocus={(e) => e.currentTarget.select()}
                    />
                    <CopyLinkButton signUrl={signUrl} copyLabel={t.copyLink} copiedLabel={t.copied} />
                  </div>
                </div>
              ) : null}

            </div>
          ) : (
            <div className="space-y-3">
              {zeroTotal ? (
                <div role="alert" className="rounded-lg border border-rose-300 bg-rose-50 p-3 text-sm font-medium text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-100" data-testid="send-quote-zero-total">
                  <p className="flex items-center gap-2">
                    <AlertTriangleIcon className="size-4 shrink-0" aria-hidden />
                    {translate(locale, 'quoteSend.zeroTotal')}
                  </p>
                </div>
              ) : unpricedLines > 0 ? (
                <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-100" data-testid="send-quote-unpriced-warning">
                  <p className="flex items-center gap-2 text-sm font-medium">
                    <AlertTriangleIcon className="size-4 shrink-0" aria-hidden />
                    {translate(locale, 'quoteSend.unpricedLines', { count: unpricedLines })}
                  </p>
                  <p className="mt-1 text-xs">{translate(locale, 'quoteSend.unpricedHint')}</p>
                </div>
              ) : null}
              {missingCompanyInfo.length > 0 ? (
                <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-100" data-testid="send-quote-company-info-warning">
                  <p className="flex items-center gap-2 text-sm font-medium">
                    <AlertTriangleIcon className="size-4 shrink-0" aria-hidden />
                    {t.companyInfoTitle}
                  </p>
                  <p className="mt-1 text-xs">{t.companyInfoBody(missingCompanyInfo.map((field) => t.companyInfoFields[field]).join(', '))}</p>
                  <Link href={COMPANY_PROFILE_PATH} className="mt-1.5 inline-block text-xs font-medium underline underline-offset-2" data-testid="send-quote-company-profile-link">
                    {t.companyInfoLink}
                  </Link>
                </div>
              ) : null}
              <div className="grid gap-3">
                <RecipientsField
                  ref={recipientsRef}
                  value={recipients}
                  onChange={(next) => {
                    setRecipientsEdited(true);
                    setRecipients(next);
                  }}
                  suggestions={appliedPrefill?.suggestions ?? []}
                  canSign
                  disabled={sending}
                  testId="send-quote-recipients"
                />

                <div className="space-y-1.5">
                  <Label htmlFor="send-quote-subject" className="text-xs">{t.subjectLabel}</Label>
                  <Input
                    id="send-quote-subject"
                    type="text"
                    className="h-9 text-sm"
                    value={subject}
                    onChange={(e) => {
                      setEdited(true);
                      setSubject(e.target.value);
                    }}
                    disabled={sending}
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="send-quote-message" className="text-xs">{t.messageLabel}</Label>
                <textarea
                  id="send-quote-message"
                  className="flex min-h-28 w-full resize-none rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring focus-visible:ring-offset-0 disabled:cursor-not-allowed disabled:opacity-50"
                  value={message}
                  onChange={(e) => {
                    setEdited(true);
                    setMessage(e.target.value);
                  }}
                  disabled={sending}
                />
              </div>
            </div>
          )}
          <SendHistoryPanel docType="quote" docId={quoteId} className="mt-4 border-t pt-3" />
        </div>

        <DialogFooter className="border-t pt-3">
          {showSuccessState ? (
            <Button type="button" className="h-10 text-sm sm:h-9" onClick={() => onOpenChange(false)}>
              {t.close}
            </Button>
          ) : (
            <>
              <Button type="button" variant="outline" className="h-10 text-sm sm:h-9" onClick={() => onOpenChange(false)} disabled={sending}>
                {t.cancel}
              </Button>
              <Button type="button" className="h-10 text-sm sm:h-9" onClick={() => void handleSend()} disabled={sending || zeroTotal} data-testid="send-quote-submit">
                {sending ? (
                  <>
                    <Loader2Icon className="size-4 animate-spin" />
                    {t.sending}
                  </>
                ) : (
                  <>
                    <SendIcon className="size-4" />
                    {/* Client report 16 Dec 2026: the disabled button of a 0 € quote says why, not « Send anyway ». */}
                    {zeroTotal
                      ? translate(locale, 'quoteSend.sendImpossibleZero')
                      : unpricedLines > 0
                        ? translate(locale, 'quoteSend.sendAnyway')
                        : isResend
                          ? t.resendSigningLink
                          : t.sendForSigning}
                  </>
                )}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
