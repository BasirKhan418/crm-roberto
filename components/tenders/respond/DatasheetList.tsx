'use client';

import { useState } from 'react';

import { FileCheck2Icon, PaperclipIcon, RefreshCwIcon, Trash2Icon } from 'lucide-react';

import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import type { TenderAttachmentView } from '@/lib/tenders/response';
import { cn } from '@/lib/utils';

type T = (key: string, vars?: Record<string, string | number>) => string;

export type DatasheetActions = {
  /** Address of one attached file. */
  url: (attachmentId: string) => string;
  onAttach: (rowId: string, file: File) => void;
  onReplace: (rowId: string, attachmentId: string, file: File) => void;
  onRemove: (attachmentId: string) => void;
  /** Files can be added (also once the quote exists: they go to the project); replaced and removed while pricing only. */
  canAdd: boolean;
  canChange: boolean;
};

/**
 * Client report 28 Dec 2026: the datasheets of a position by name — open, replace, remove — instead of a number of
 * files.
 */
export function DatasheetList({ rowId, label, sheets, required, actions, t }: { rowId: string; label: string; sheets: readonly TenderAttachmentView[]; required: boolean; actions: DatasheetActions; t: T }) {
  const [removing, setRemoving] = useState<TenderAttachmentView | null>(null);
  const iconButton = 'relative inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded text-foreground/80 hover:bg-muted hover:text-foreground focus-within:ring-2 focus-within:ring-ring focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none';
  return (
    <div className="space-y-1" data-testid={`respond-datasheets-${rowId}`}>
      {sheets.length ? (
        <ul className="space-y-1" aria-label={t('datasheetsOf', { number: label })}>
          {sheets.map((sheet) => (
            <li key={sheet.attachmentId} className="flex items-center gap-1 rounded-md border border-emerald-300 bg-emerald-50 pl-2 text-sm text-emerald-950 dark:bg-emerald-950/40 dark:text-emerald-100">
              <FileCheck2Icon className="size-3.5 shrink-0" aria-hidden />
              <a
                href={actions.url(sheet.attachmentId)}
                target="_blank"
                rel="noopener noreferrer"
                className="min-w-0 flex-1 truncate py-1 font-medium underline-offset-2 hover:underline"
                title={t('openDatasheet', { name: sheet.fileName })}
                data-testid={`respond-datasheet-${sheet.attachmentId}`}
              >
                {sheet.fileName}
              </a>
              {actions.canChange ? (
                <>
                  <label className={iconButton} title={t('replaceDatasheet', { name: sheet.fileName })}>
                    <RefreshCwIcon className="size-3.5" aria-hidden />
                    <span className="sr-only">{t('replaceDatasheet', { name: sheet.fileName })}</span>
                    <input
                      type="file"
                      className="sr-only"
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        event.target.value = '';
                        if (file) actions.onReplace(rowId, sheet.attachmentId, file);
                      }}
                      data-testid={`respond-datasheet-replace-${sheet.attachmentId}`}
                    />
                  </label>
                  <button type="button" className={iconButton} title={t('removeDatasheet', { name: sheet.fileName })} aria-label={t('removeDatasheet', { name: sheet.fileName })} onClick={() => setRemoving(sheet)} data-testid={`respond-datasheet-remove-${sheet.attachmentId}`}>
                    <Trash2Icon className="size-3.5" aria-hidden />
                  </button>
                </>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {actions.canAdd ? (
        <label
          className={cn(
            'relative inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 text-sm font-medium focus-within:ring-2 focus-within:ring-ring',
            required && sheets.length === 0 ? 'border-amber-500 bg-amber-50 text-amber-950 dark:bg-amber-950/40 dark:text-amber-100' : 'border-input text-foreground hover:bg-muted',
          )}
          title={required && sheets.length === 0 ? t('datasheet') : undefined}
        >
          <PaperclipIcon className="size-3.5" aria-hidden />
          <span>{sheets.length ? t('addDatasheet') : t('attachDatasheet')}</span>
          <input
            type="file"
            className="sr-only"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) actions.onAttach(rowId, file);
            }}
            data-testid={`respond-datasheet-add-${rowId}`}
          />
        </label>
      ) : required && sheets.length === 0 ? (
        <p className="text-sm text-amber-900 dark:text-amber-200">{t('datasheet')}</p>
      ) : null}
      <AlertDialog open={removing !== null} onOpenChange={(open) => (!open ? setRemoving(null) : undefined)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('removeDatasheetTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{t('removeDatasheetBody', { name: removing?.fileName ?? '' })}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (removing) actions.onRemove(removing.attachmentId);
                setRemoving(null);
              }}
              data-testid="respond-datasheet-remove-confirm"
            >
              {t('removeDatasheetConfirm')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
