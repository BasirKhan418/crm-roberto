'use client';

import { useState } from 'react';

import { Trash2Icon } from 'lucide-react';
import { toast } from 'sonner';

import { hrText, type Locale } from '@/components/hr/shared';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { apiMessageText, sendBusinessRequest } from '@/hooks/business-query';

/** Deletes one entry of an employee file, after a question. */
export function DeleteButton({ url, label, locale, onDeleted }: { url: string; label: string; locale: Locale; onDeleted: () => Promise<unknown> | void }) {
  const t = hrText(locale);
  const [asking, setAsking] = useState(false);
  async function remove() {
    const result = await sendBusinessRequest(url, 'DELETE');
    setAsking(false);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('actions.deleted'));
    await onDeleted();
  }
  return (
    <>
      <Button type="button" size="icon" variant="ghost" className="size-11 sm:size-8" aria-label={label} title={label} onClick={() => setAsking(true)}>
        <Trash2Icon className="size-4" aria-hidden />
      </Button>
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('confirmDelete.title')}</AlertDialogTitle>
            <AlertDialogDescription>{t('confirmDelete.description')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('actions.cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={() => void remove()} data-testid="hr-delete-confirm">
              {t('actions.delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
