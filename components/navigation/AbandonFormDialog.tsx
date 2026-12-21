'use client';

/**
 * Client spec 21 Dec 2026 §1.2 (G2): « Annuler » on the creation forms (quote, invoice, amendment).
 * « Voulez-vous vraiment abandonner ce devis ? Rien ne sera enregistré. » → Oui / Non.
 */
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
import { buttonVariants } from '@/components/ui/button';
import { useLocale } from '@/components/providers/locale-provider';
import { translate } from '@/lib/i18n/messages';

export type AbandonDocumentKind = 'quote' | 'invoice' | 'amendment' | 'extraWork';

export function AbandonFormDialog({
  open,
  onOpenChange,
  documentKind,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  documentKind: AbandonDocumentKind;
  onConfirm: () => void;
}) {
  const { locale } = useLocale();
  const t = (key: string) => translate(locale, `abandonForm.${key}`);
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent showCloseButton={false} className="max-w-md pr-5" data-testid="abandon-form-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle className="text-base">{t('title')}</AlertDialogTitle>
          <AlertDialogDescription className="text-sm leading-relaxed">{t(documentKind)}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel data-testid="abandon-no">{t('no')}</AlertDialogCancel>
          <AlertDialogAction
            className={buttonVariants({ variant: 'destructive' })}
            data-testid="abandon-yes"
            onClick={() => {
              onOpenChange(false);
              onConfirm();
            }}
          >
            {t('yes')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
