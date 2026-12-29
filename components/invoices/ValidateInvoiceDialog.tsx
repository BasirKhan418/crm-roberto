'use client';

/**
 * « Valider la facture » / « Valider et envoyer »: the one confirmation before a draft gets its final number and is
 * locked (invoice page, creation form and edit form). The rules stay those of POST /api/invoices/[id]/issue.
 */
import { Loader2Icon } from 'lucide-react';

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { translate } from '@/lib/i18n/messages';

const TEXT = {
  en: {
    title: 'Validate this invoice?',
    body: 'The final number will be given. The invoice can then no longer be edited or deleted: corrections go through a credit note.',
    sendNext: 'The sending window opens next.',
    cancel: 'Cancel',
    busy: 'Validating…',
    withoutAddress: 'Validate without address',
    andSend: 'Validate and send',
    confirm: 'Validate',
  },
  fr: {
    title: 'Valider la facture ?',
    body: 'Le numéro définitif sera attribué. La facture ne pourra ensuite plus être modifiée ni supprimée : toute correction passera par un avoir.',
    sendNext: 'La fenêtre d’envoi s’ouvre ensuite.',
    cancel: 'Annuler',
    busy: 'Validation…',
    withoutAddress: 'Valider sans adresse',
    andSend: 'Valider et envoyer',
    confirm: 'Valider',
  },
};

export function ValidateInvoiceDialog({
  open,
  onOpenChange,
  locale,
  busy,
  addressMissing,
  andSend,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  locale: 'en' | 'fr';
  busy: boolean;
  addressMissing: boolean;
  /** « Valider et envoyer ». */
  andSend: boolean;
  onConfirm: () => void;
}) {
  const t = TEXT[locale];
  return (
    <AlertDialog open={open} onOpenChange={(next) => (busy ? undefined : onOpenChange(next))}>
      <AlertDialogContent data-testid="invoice-issue-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle>{t.title}</AlertDialogTitle>
          <AlertDialogDescription>{andSend ? `${t.body} ${t.sendNext}` : t.body}</AlertDialogDescription>
        </AlertDialogHeader>
        {addressMissing ? (
          <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200" data-testid="invoice-issue-address-warning">
            {translate(locale, 'invoices.draft.missingAddress')}
          </p>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel asChild>
            <Button type="button" variant="outline" disabled={busy}>
              {t.cancel}
            </Button>
          </AlertDialogCancel>
          <AlertDialogAction asChild>
            <Button
              type="button"
              disabled={busy}
              onClick={(event) => {
                event.preventDefault();
                onConfirm();
              }}
              data-testid="invoice-issue-confirm"
            >
              {busy ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
              {busy ? t.busy : addressMissing ? t.withoutAddress : andSend ? t.andSend : t.confirm}
            </Button>
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
