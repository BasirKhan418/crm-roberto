'use client';

import { useSendTemplatePreview, type SendTemplatePreview } from '@/hooks/useSendTemplatePreview';
import { useCallback, useEffect, useRef, useState } from 'react';
import Image from 'next/image';

import { AlertTriangleIcon, Loader2Icon, MailIcon } from 'lucide-react';
import { toast } from 'sonner';

import { RecipientsField, type RecipientsFieldHandle } from '@/components/send/RecipientsField';
import { SendHistoryPanel, useSendHistory, useSendPrefill } from '@/components/send/SendHistoryPanel';
import { SEND_WINDOW_CLASS } from '@/components/send/send-window';
import { checkRecipients, type SendRecipients } from '@/lib/send/recipients';
import { formatInvoiceDisplayNumber, resolveTranslatedError, translate } from '@/lib/i18n/messages';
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
import { Label } from '@/components/ui/label';
import { localizeServerMessage } from "@/lib/i18n/client-locale";
import { companyText } from '@/lib/i18n/company-text';
import { cn } from '@/lib/utils';

type Locale = 'en' | 'fr';
type InvoiceSendMode = 'normal' | 'online';

interface SendInvoiceModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  invoiceId: string;
  invoiceNumber: string;
  clientEmail: string | null | undefined;
  clientName?: string | null;
  /** Client report 17 Dec 2026 (I8): the invoice's client has no address (a mandatory mention). */
  clientAddressMissing?: boolean;
  companyName?: string | null;
  locale: Locale;
  onSent?: () => void;
  /** Garage report 18 Dec 2026 (RG12): nothing to collect (paid copy, credit note): no online payment button. */
  noOnlinePayment?: boolean;
  /** Client report 27 Dec 2026: the payment due date is part of the default message. */
  dueDate?: string | Date | null;
  /** Already sent once: the buttons say « Renvoyer ». */
  alreadySent?: boolean;
  /** Client spec 21 Dec 2026 §4.2: the situation's number — offers « Envoyer comme décompte » (situations only). */
  statementNumber?: number | null;
}

const translations = {
  en: {
    title: 'Send invoice by email',
    description: 'Send this invoice as a PDF attachment with your logo and details. Optionally include online payment.',
    emailLabel: 'Client email',
    emailPlaceholder: 'client@example.com',
    subjectLabel: 'Subject',
    messageLabel: 'Message',
    cancel: 'Cancel',
    sendNormal: 'Send by email',
    sendOnline: 'Send with payment link',
    resendNormal: 'Resend by email',
    resendOnline: 'Resend with payment link',
    sendingNormal: 'Sending invoice...',
    sendingOnline: 'Sending invoice with payment link...',
    modeHint: 'By email: the PDF only. With payment link: adds a secure pay button in the email and the PDF.',
    emailRequired: 'Client email is required',
    successNormal: 'Invoice sent successfully',
    asStatement: 'Send as a statement',
    asStatementHint: 'The same PDF, titled « Statement no. {n} », sent on its own.',
    statementSubject: (n: number, invoiceNumber: string) => `Statement no. ${n} – ${invoiceNumber}`,
    statementSent: 'Statement sent',
    successOnline: 'Invoice sent with its payment link',
    error: 'Failed to send invoice',
    stripeErrorTitle: 'Stripe is not connected',
    stripeErrorDescription: 'Please connect Stripe to send invoices with online payment.',
    connectStripe: 'Connect Stripe',
    connectRedirecting: 'Redirecting to Stripe onboarding...',
    wireDisconnected: 'Wire disconnected illustration placeholder',
    defaultSubject: (invoiceNumber: string) => `Invoice ${invoiceNumber}`,
    defaultMessage: (invoiceNumber: string, clientName?: string | null, senderCompany?: string | null, dueDate?: string | null) => {
      const greeting = clientName ? `Dear ${clientName},` : 'Hello,';
      const due = dueDate ? `\n\nPayment due date: ${dueDate}.` : '';
      const signOff = senderCompany ? `Best regards,\n${senderCompany}` : 'Best regards,';
      return `${greeting}\n\nPlease find attached your invoice ${invoiceNumber}.${due}\n\nIf you have any questions about this invoice, feel free to reply to this email.\n\n${signOff}`;
    },
  },
  fr: {
    title: 'Envoyer la facture par e-mail',
    description: 'Envoyez cette facture en PDF joint avec votre logo et vos coordonnées. Le paiement en ligne est optionnel.',
    emailLabel: 'E-mail du client',
    emailPlaceholder: 'client@exemple.com',
    subjectLabel: 'Objet',
    messageLabel: 'Message',
    cancel: 'Annuler',
    sendNormal: 'Envoyer par e-mail',
    sendOnline: 'Envoyer avec lien de paiement',
    resendNormal: 'Renvoyer par e-mail',
    resendOnline: 'Renvoyer avec lien de paiement',
    sendingNormal: 'Envoi de la facture...',
    sendingOnline: 'Envoi de la facture avec lien de paiement...',
    modeHint: 'Par e-mail : le PDF uniquement. Avec lien de paiement : ajoute un bouton de paiement sécurisé dans l’e-mail et le PDF.',
    emailRequired: "L'e-mail du client est requis",
    successNormal: 'Facture envoy\u00e9e avec succ\u00e8s',
    asStatement: 'Envoyer comme d\u00e9compte',
    asStatementHint: 'Le m\u00eame PDF, intitul\u00e9 \u00ab D\u00e9compte n\u00b0 {n} \u00bb, envoy\u00e9 seul.',
    statementSubject: (n: number, invoiceNumber: string) => `D\u00e9compte n\u00b0 ${n} \u2013 ${invoiceNumber}`,
    statementSent: 'D\u00e9compte envoy\u00e9',
    successOnline: 'Facture envoyée avec son lien de paiement',
    error: "Impossible d'envoyer la facture",
    stripeErrorTitle: "Stripe n'est pas connect\u00e9",
    stripeErrorDescription: 'Veuillez connecter Stripe pour envoyer des factures avec paiement en ligne.',
    connectStripe: 'Connecter Stripe',
    connectRedirecting: "Redirection vers l'onboarding Stripe...",
    wireDisconnected: 'Emplacement illustration c\u00e2ble d\u00e9connect\u00e9',
    defaultSubject: (invoiceNumber: string) => `Facture ${invoiceNumber}`,
    defaultMessage: (invoiceNumber: string, clientName?: string | null, senderCompany?: string | null, dueDate?: string | null) => {
      const greeting = clientName ? `Bonjour ${clientName},` : 'Bonjour,';
      const due = dueDate ? `\n\nDate d’échéance du paiement : ${dueDate}.` : '';
      const signOff = senderCompany ? `Bien cordialement,\n${senderCompany}` : 'Bien cordialement,';
      return `${greeting}\n\nVeuillez trouver ci-joint votre facture ${invoiceNumber}.${due}\n\nSi vous avez des questions sur cette facture, vous pouvez r\u00e9pondre \u00e0 cet e-mail.\n\n${signOff}`;
    },
  },
};

export default function SendInvoiceModal({
  open,
  onOpenChange,
  invoiceId,
  invoiceNumber,
  clientEmail,
  clientName,
  clientAddressMissing = false,
  companyName,
  locale,
  onSent,
  noOnlinePayment = false,
  statementNumber = null,
  dueDate = null,
  alreadySent = false,
}: SendInvoiceModalProps) {
  const t = companyText(translations[locale], locale);
  const displayInvoiceNumber = formatInvoiceDisplayNumber(locale, invoiceNumber);

  const [resolvedCompanyName, setResolvedCompanyName] = useState<string | null>(companyName ?? null);

  // Nothing to collect (paid copy, credit note): no due date in the message.
  const dueDateText = dueDate && !noOnlinePayment ? new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB').format(new Date(dueDate)) : null;

  const getInitialSubject = useCallback(() => t.defaultSubject(displayInvoiceNumber), [displayInvoiceNumber, t]);
  const getInitialMessage = useCallback(
    () => t.defaultMessage(displayInvoiceNumber, clientName, resolvedCompanyName, dueDateText),
    [displayInvoiceNumber, t, clientName, resolvedCompanyName, dueDateText]
  );

  // Client spec 21 Dec 2026 §1.3 (G3): 1 main recipient + unlimited Cc, pre-filled (bill-to, client, last send…).
  const [recipients, setRecipients] = useState<SendRecipients>({ to: (clientEmail || '').trim().toLowerCase(), cc: [] });
  const [recipientsEdited, setRecipientsEdited] = useState(false);
  const { prefill } = useSendPrefill('invoice', invoiceId, open);
  const [appliedPrefill, setAppliedPrefill] = useState<typeof prefill>(null);
  if (prefill && prefill !== appliedPrefill) {
    setAppliedPrefill(prefill);
    if (!recipientsEdited && prefill.to) setRecipients({ to: prefill.to, cc: prefill.cc });
  }
  const { mutate: mutateHistory } = useSendHistory('invoice', invoiceId);
  const [subject, setSubject] = useState(getInitialSubject);
  const [message, setMessage] = useState(getInitialMessage);
  const [sendingMode, setSendingMode] = useState<InvoiceSendMode | null>(null);
  const [asStatement, setAsStatement] = useState(false);
  const [showStripeError, setShowStripeError] = useState(false);
  // M07/B5–F3: optional extra recipients + cc (collapsed by default: the one-click send stays as before).
  // M02/F5: prefill subject / message from the company template (only until the user edits them).
  const [edited, setEdited] = useState(false);
  const [appliedTemplate, setAppliedTemplate] = useState<SendTemplatePreview | null>(null);
  const template = useSendTemplatePreview('invoices', invoiceId, locale, open);
  if (template && template !== appliedTemplate) {
    setAppliedTemplate(template);
    if (!edited) {
      if (template.subject) setSubject(template.subject);
      if (template.body) setMessage(template.body);
    }
  }

  useEffect(() => {
    if (!open) {
      return;
    }

    setResolvedCompanyName(companyName ?? null);

    if (companyName?.trim()) {
      return;
    }

    let cancelled = false;

    const loadCompanyProfile = async () => {
      try {
        const response = await fetch('/api/cprofile', { method: 'GET', cache: 'no-store' });
        if (!response.ok) {
          return;
        }

        const payload = (await response.json()) as {
          success?: boolean;
          profile?: { companyName?: string | null; ownerName?: string | null };
        };

        if (!cancelled && payload.success && payload.profile) {
          setResolvedCompanyName(payload.profile.companyName || payload.profile.ownerName || null);
        }
      } catch {
        // Ignore profile fetch failure and keep existing fallback.
      }
    };

    void loadCompanyProfile();

    return () => {
      cancelled = true;
    };
  }, [open, companyName]);

  const sending = sendingMode !== null;
  const recipientsRef = useRef<RecipientsFieldHandle>(null);
  // Client report 27 Dec 2026: set in the click itself (the disabled state only comes with the next render).
  const inFlight = useRef(false);

  const handleOpenChange = (nextOpen: boolean) => {
    if (nextOpen) {
      setRecipients(appliedPrefill?.to ? { to: appliedPrefill.to, cc: appliedPrefill.cc } : { to: (clientEmail || '').trim().toLowerCase(), cc: [] });
      setRecipientsEdited(false);
      setSubject(appliedTemplate?.subject || getInitialSubject());
      setMessage(appliedTemplate?.body || getInitialMessage());
      setEdited(false);
      setShowStripeError(false);
      setSendingMode(null);
    }
    onOpenChange(nextOpen);
  };

  function isStripeNotConnectedError(message: string): boolean {
    const normalized = message.toLowerCase();
    return normalized.includes('stripe') && normalized.includes('connect');
  }

  function handleConnectStripeClick() {
    toast.info(t.connectRedirecting);
    window.location.assign('/api/stripe/connect');
  }

  async function handleSend(mode: InvoiceSendMode) {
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
    setSendingMode(mode);
    try {
      const response = await fetch(`/api/invoices/${invoiceId}/send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: checked.value.to,
          subject: subject.trim(),
          message: message.trim(),
          locale,
          sendMode: mode,
          to: [checked.value.to],
          cc: checked.value.cc,
          asStatement: statementNumber ? asStatement : false,
        }),
      });

      const payload = (await response.json()) as { success?: boolean; message?: string };
      if (!response.ok || !payload.success) {
        const resolvedMessage = localizeServerMessage(payload.message || t.error);
        if (mode === 'online' && isStripeNotConnectedError(resolvedMessage)) {
          setShowStripeError(true);
          return;
        }
        throw new Error(resolvedMessage);
      }

      toast.success(statementNumber && asStatement ? t.statementSent : mode === 'online' ? t.successOnline : t.successNormal);
      void mutateHistory();
      onSent?.();
      onOpenChange(false);
    } catch (error) {
      toast.error(resolveTranslatedError(locale, error, t.error));
    } finally {
      inFlight.current = false;
      setSendingMode(null);
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className={cn(SEND_WINDOW_CLASS, 'flex w-[calc(100vw-1rem)] max-w-lg flex-col gap-2.5 overflow-hidden scroll-pb-24 p-3.5 pb-3.5 [&_button[data-slot=button]]:focus-visible:ring-inset [&_input[data-slot=input]]:focus-visible:ring-inset [&_textarea]:focus-visible:ring-inset [&_textarea]:focus-visible:ring-offset-0 sm:w-[calc(100vw-2rem)] sm:p-4 sm:pb-4')}>
        <div className="relative flex min-h-0 flex-1 flex-col gap-2.5">
          {sending ? (
            <div className="absolute inset-0 z-20 flex items-center justify-center rounded-lg bg-background/80 p-4 backdrop-blur-[1px]">
              <div className="flex w-full max-w-xs items-center gap-3 rounded-xl border border-border bg-card p-3 shadow-sm">
                <Loader2Icon className="size-5 shrink-0 animate-spin" />
                <p className="text-sm text-foreground">{sendingMode === 'online' ? t.sendingOnline : t.sendingNormal}</p>
              </div>
            </div>
          ) : null}

        {showStripeError ? (
          <>
            <DialogHeader className="gap-1 pr-12">
              <DialogTitle className="flex items-center gap-2 text-base sm:text-lg">
                <AlertTriangleIcon className="size-4 text-amber-700" />
                {t.stripeErrorTitle}
              </DialogTitle>
              <DialogDescription className="text-xs sm:text-sm">{t.stripeErrorDescription}</DialogDescription>
            </DialogHeader>

            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-1 text-sm">
              <div className="flex min-h-40 items-center justify-center rounded-xl border border-dashed border-amber-300 bg-amber-50/60 p-3 sm:p-4">
                <div className="relative aspect-3/2 w-full max-w-[320px]">
                  <Image
                    src="/stripe.png"
                    alt={t.wireDisconnected}
                    fill
                    sizes="(max-width: 640px) 70vw, 320px"
                    className="object-contain"
                    quality={100}
                    priority
                  />
                </div>
              </div>
            </div>

            <DialogFooter className="border-t pt-3">
              <Button type="button" variant="outline" className="h-10 text-sm sm:h-9" onClick={() => onOpenChange(false)}>
                {t.cancel}
              </Button>
              <Button type="button" className="h-10 text-sm sm:h-9" onClick={handleConnectStripeClick}>
                {t.connectStripe}
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader className="gap-1 pr-12">
              <DialogTitle className="flex items-center gap-2 text-base sm:text-lg">
                <MailIcon className="size-4" />
                {t.title}
              </DialogTitle>
              <DialogDescription className="text-xs sm:text-sm">{t.description}</DialogDescription>
            </DialogHeader>

            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-1 text-sm">
              <div className="grid gap-3">
                <RecipientsField
                  ref={recipientsRef}
                  value={recipients}
                  onChange={(next) => {
                    setRecipientsEdited(true);
                    setRecipients(next);
                  }}
                  suggestions={appliedPrefill?.suggestions ?? []}
                  disabled={sending}
                  testId="invoice-send-recipients"
                />

                {statementNumber ? (
                  <label className="flex items-start gap-2 rounded-md border p-2.5" data-testid="invoice-send-as-statement">
                    <input
                      type="checkbox"
                      className="mt-0.5 size-4 accent-primary"
                      checked={asStatement}
                      disabled={sending}
                      onChange={(event) => {
                        const next = event.target.checked;
                        setAsStatement(next);
                        // The default subject follows the choice (a typed subject is kept).
                        const defaultInvoice = t.defaultSubject(displayInvoiceNumber);
                        const defaultStatement = t.statementSubject(statementNumber, displayInvoiceNumber);
                        if (subject === defaultInvoice || subject === defaultStatement) setSubject(next ? defaultStatement : defaultInvoice);
                      }}
                    />
                    <span className="space-y-0.5">
                      <span className="block text-sm font-medium">{t.asStatement}</span>
                      <span className="block text-xs text-muted-foreground">{t.asStatementHint.replace('{n}', String(statementNumber))}</span>
                    </span>
                  </label>
                ) : null}

                <div className="space-y-1.5">
                  <Label htmlFor="send-invoice-subject" className="text-xs">{t.subjectLabel}</Label>
                  <Input
                    id="send-invoice-subject"
                    type="text"
                    className="h-9 text-sm"
                    value={subject}
                    onChange={(event) => {
                      setEdited(true);
                      setSubject(event.target.value);
                    }}
                    disabled={sending}
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="send-invoice-message" className="text-xs">{t.messageLabel}</Label>
                <textarea
                  id="send-invoice-message"
                  className="flex min-h-28 w-full resize-none rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring focus-visible:ring-offset-0 disabled:cursor-not-allowed disabled:opacity-50"
                  value={message}
                  onChange={(event) => {
                    setEdited(true);
                    setMessage(event.target.value);
                  }}
                  disabled={sending}
                />
              </div>

              {/* R9: the lone invoice number under the message is gone (it is already in the title and subject). */}
              {clientAddressMissing ? (
                <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200" data-testid="send-invoice-address-missing">
                  {locale === 'fr'
                    ? "Attention : ce client n'a pas d'adresse, mention obligatoire de la facture. Complétez la fiche client (un avoir sera nécessaire pour corriger une facture émise)."
                    : 'Warning: this client has no address, a mandatory mention on an invoice. Complete the client record (an issued invoice can only be corrected by a credit note).'}
                </p>
              ) : null}
              <p className="text-xs text-muted-foreground">{t.modeHint}</p>
              <SendHistoryPanel docType="invoice" docId={invoiceId} className="border-t pt-3" />
              {statementNumber ? <SendHistoryPanel docType="decompte" docId={invoiceId} className="border-t pt-3" /> : null}
            </div>

            <DialogFooter className="grid grid-cols-1 gap-2 border-t pt-3 sm:grid-cols-2">
              <Button type="button" variant="outline" className="h-auto min-h-10 w-full py-2 text-sm sm:h-auto sm:min-h-9 sm:col-span-1" onClick={() => onOpenChange(false)} disabled={sending}>
                {t.cancel}
              </Button>
              <Button
                type="button"
                variant="secondary"
                className="h-auto min-h-10 w-full bg-slate-700 py-2 text-sm text-white hover:bg-slate-800 sm:h-auto sm:min-h-9 sm:col-span-1"
                onClick={() => void handleSend('normal')}
                disabled={sending}
                data-testid="invoice-send-normal"
              >
                {sendingMode === 'normal' ? <Loader2Icon className="size-4 animate-spin" /> : null}
                <span className="text-center leading-tight">{alreadySent ? t.resendNormal : t.sendNormal}</span>
              </Button>
              {noOnlinePayment ? null : (
              <Button
                type="button"
                className="h-auto min-h-10 w-full py-2 text-sm sm:h-auto sm:min-h-9 sm:col-span-2"
                onClick={() => void handleSend('online')}
                disabled={sending}
                data-testid="invoice-send-online"
              >
                {sendingMode === 'online' ? <Loader2Icon className="size-4 animate-spin" /> : null}
                <span className="text-center leading-tight">{alreadySent ? t.resendOnline : t.sendOnline}</span>
              </Button>
              )}
            </DialogFooter>
          </>
        )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
